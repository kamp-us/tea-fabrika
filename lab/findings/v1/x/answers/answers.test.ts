/** A caller that is not sure asks the question before it sends again. Three stories and their controls. */
import { writeFileSync } from "node:fs";
import { join } from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { closeAll, folder, open } from "../../w-doors/kit.ts";
import { Lab, order, test } from "./order.ts";

afterEach(async () => {
  await closeAll();
  test.bug = false;
});
const start = (dir: string, version: Parameters<typeof order>[0] = "first") => {
  const made = order(version);
  return open(Lab, dir, made.Order, made.OrderLive);
};
type P = Awaited<ReturnType<typeof start>>;
const replay = (p: P, place: number): Promise<any> => p.run(p.p.replay(place));
const total = (p: P): Promise<number> => p.run(p.p.view("total"));
const answerOf = async (p: P, id: string): Promise<unknown> =>
  ((await p.run(p.p.view("answers"))) as Record<string, unknown>)[`in:${id}`];

/** The caller wants 3 crates added once. It does not trust what a resend says: it asks, and sends again if nothing is there. */
const asksFirst = async (p: P, id: string) => {
  const found = await answerOf(p, id);
  if (found !== undefined) return { found, sentAgain: false };
  await p.how("add", { crates: 3 }, `${id}-again`);
  return { found: await answerOf(p, `${id}-again`), sentAgain: true };
};

describe("control", () => {
  it("a message that ran well: the answer is there under its id, also after a reopen, and nothing is sent again", async () => {
    const dir = folder();
    let p = await start(dir);
    await p.how("add", { crates: 3 }, "m1");
    await p.kill();
    p = await start(dir);
    expect(await asksFirst(p, "m1")).toEqual({ found: { crates: 3 }, sentAgain: false });
    expect(await total(p)).toBe(3);
  });

  it("a message that died and nobody replayed: no answer, the caller sends again, and the work is done once", async () => {
    const p = await start(folder());
    test.bug = true;
    expect(await p.how("add", { crates: 3 }, "m1")).toBe("refused: died");
    test.bug = false;
    expect(await asksFirst(p, "m1")).toEqual({ found: { crates: 3 }, sentAgain: true });
    expect(await total(p)).toBe(3);
  });
});

describe("a later version changes the shape of the answer", () => {
  it("with no default the open is refused, by the state's name and with the mend", async () => {
    const dir = folder();
    const p = await start(dir);
    await p.how("add", { crates: 3 }, "m1");
    await p.kill();
    const said = await start(dir, "strict").then(
      () => "opened",
      (error) => String(error),
    );
    expect(said).toMatch(/NotOpened/);
    expect(said).toMatch(/answers/);
    expect(said).toMatch(/withDecodingDefaultKey/);
    // The first version still opens it.
    expect(await answerOf(await start(dir), "m1")).toEqual({ crates: 3 });
  });

  it("with a default the old answer reads in the new shape, and the caller sends nothing again", async () => {
    const dir = folder();
    let p = await start(dir);
    await p.how("add", { crates: 3 }, "m1");
    await p.kill();
    p = await start(dir, "mended");
    expect(await asksFirst(p, "m1")).toEqual({
      found: { crates: 3, unit: "crate" },
      sentAgain: false,
    });
    // The old id sent again runs nothing and has no saved reply to misread.
    expect(await p.how("add", { crates: 3 }, "m1")).toMatch(/^ok/);
    expect(await total(p)).toBe(3);
  });
});

describe("a message that died, replayed well by a person", () => {
  it("the old id still says refused, the question has the answer, and the work is done once", async () => {
    const dir = folder();
    let p = await start(dir);
    test.bug = true;
    await p.how("add", { crates: 3 }, "m1");
    test.bug = false;
    expect(await replay(p, 1)).toMatchObject({ _tag: "step" });
    expect(await p.how("add", { crates: 3 }, "m1")).toBe("refused: died");
    expect(await asksFirst(p, "m1")).toEqual({ found: { crates: 3 }, sentAgain: false });
    await p.kill();
    p = await start(dir);
    expect(await asksFirst(p, "m1")).toEqual({ found: { crates: 3 }, sentAgain: false });
    expect(await total(p)).toBe(3);
  });
});

describe("what it costs", () => {
  // The first form of this test asked for 10,000 kept answers and did not get there in 300 seconds.
  it("a step with 100, 500 and 2,000 kept answers", async () => {
    const p = await start(folder());
    let have = 0;
    const fill = async (upTo: number) => {
      for (; have < upTo; have += 50)
        await Promise.all(Array.from({ length: 50 }, () => p.how("add", { crates: 0 })));
    };
    const time = async () => {
      const from = performance.now();
      for (let n = 0; n < 20; n++) await p.how("add", { crates: 0 });
      have += 20;
      return Math.round(((performance.now() - from) / 20) * 100) / 100;
    };
    const times: Record<string, number> = {};
    for (const size of [100, 500, 2000]) {
      const from = performance.now();
      await fill(size);
      times[`filling up to ${size} (s)`] = Math.round((performance.now() - from) / 10) / 100;
      times[`a step, ${size} answers kept (ms)`] = await time();
    }
    const from = performance.now();
    await p.run(p.p.view("answers"));
    times["the question for all of them (ms)"] = Math.round((performance.now() - from) * 100) / 100;
    writeFileSync(join(import.meta.dirname, "times.json"), `${JSON.stringify(times, null, 2)}\n`);
  }, 240_000);
});
