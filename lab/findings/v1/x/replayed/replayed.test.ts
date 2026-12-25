/**
 * A message whose step died, replayed well by a person, and the caller who sends the old id again.
 * The control is the `join2` worker's kernel. `./kernel` is that kernel with the mend: the old id answers with its
 * last replay that was kept.
 */
import { writeFileSync } from "node:fs";
import { join } from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { closeAll, folder, open } from "../../w-doors/kit.ts";
import * as Before from "../join2/room.ts";
import * as Mended from "./room.ts";

afterEach(async () => {
  await closeAll();
  Before.reset();
  Mended.reset();
});

const kernels = { "the worker's kernel": Before, "with the mend": Mended } as const;
const start = (lab: typeof Before, dir: string) => {
  const made = lab.room();
  return open(lab.Joined2, dir, made.Room, made.RoomLive);
};
type P = Awaited<ReturnType<typeof start>>;
const replay = (p: P, place: number): Promise<any> => p.run(p.p.replay(place));
const things = async (p: P): Promise<Array<string>> =>
  ((await p.run(p.p.view("things"))) as Array<{ text: string }>).map(({ text }) => text);

/** The caller wants one thing with the text "a". After `refused` it believes nothing is kept, and sends a new id. */
const careful = async (p: P, id: string) => {
  const said = await p.how("add", { text: "a" }, id);
  return said.startsWith("refused")
    ? [said, await p.how("add", { text: "a" }, `${id}-again`)]
    : [said];
};

for (const [name, lab] of Object.entries(kernels)) {
  describe(`control, ${name}`, () => {
    it("a message that ran well: the old id gives its answer and one thing is there", async () => {
      const p = await start(lab, folder());
      expect(await p.how("add", { text: "a" }, "m1")).toBe('ok "in:m1/0"');
      expect(await careful(p, "m1")).toEqual(['ok "in:m1/0"']);
      expect(await things(p)).toEqual(["a"]);
    });

    it("a message that died and nobody replayed: the old id says refused, and nothing is kept", async () => {
      const dir = folder();
      let p = await start(lab, dir);
      lab.test.bug = true;
      expect(await p.how("add", { text: "a" }, "m1")).toBe("refused: died");
      expect(await p.how("add", { text: "a" }, "m1")).toBe("refused: died");
      expect(await things(p)).toEqual([]);
      await p.kill();
      p = await start(lab, dir);
      expect(await p.how("add", { text: "a" }, "m1")).toBe("refused: died");
    });

    it("a replay that died too: the old id still says refused", async () => {
      const p = await start(lab, folder());
      lab.test.bug = true;
      await p.how("add", { text: "a" }, "m1");
      expect(await replay(p, 1)).toMatchObject({ _tag: "refused" });
      expect(await p.how("add", { text: "a" }, "m1")).toBe("refused: died");
      expect(await things(p)).toEqual([]);
    });
  });
}

describe("a message that died, replayed well by a person, and the old id sent again", () => {
  const story = async (lab: typeof Before) => {
    const dir = folder();
    let p = await start(lab, dir);
    lab.test.bug = true;
    await p.how("add", { text: "a" }, "m1"); // the caller never hears of it: its line was cut
    lab.test.bug = false;
    expect(await replay(p, 1)).toMatchObject({ _tag: "step", reply: "in:m1/0" });
    const said = await careful(p, "m1");
    const now = await things(p);
    await p.kill();
    p = await start(lab, dir);
    const again = await p.how("add", { text: "a" }, "m1");
    return { said, now, again, after: await things(p) };
  };

  it("the worker's kernel: the old id says refused for good, and the caller makes the thing twice", async () => {
    expect(await story(Before)).toEqual({
      said: ["refused: died", 'ok "in:m1-again/0"'],
      now: ["a", "a"],
      again: "refused: died",
      after: ["a", "a"],
    });
  });

  it("with the mend: the old id gives the replay's answer, also after a reopen, and the thing is there once", async () => {
    expect(await story(Mended)).toEqual({
      said: ['ok "in:m1/0"'],
      now: ["a"],
      again: 'ok "in:m1/0"',
      after: ["a"],
    });
  });

  it("with the mend: a replay that died and was replayed again by its own place answers the old id too", async () => {
    const p = await start(Mended, folder());
    Mended.test.bug = true;
    await p.how("add", { text: "a" }, "m1");
    expect(await replay(p, 1)).toMatchObject({ _tag: "refused", cursor: 2 });
    Mended.test.bug = false;
    expect(await replay(p, 2)).toMatchObject({ _tag: "step", reply: "in:m1/0" });
    expect(await p.how("add", { text: "a" }, "m1")).toBe('ok "in:m1/0"');
    expect(await things(p)).toEqual(["a"]);
  });
});

describe("what the mend costs", () => {
  // The look for a replay reads the inbox from its start. It runs only for an old id whose step died.
  it("an old id that died and was never replayed, sent again, with 3,000 messages after it", async () => {
    const times: Record<string, Record<string, number>> = {};
    for (const [name, lab] of Object.entries(kernels)) {
      const p = await start(lab, folder());
      lab.test.bug = true;
      await p.how("add", { text: "a" }, "dead");
      lab.test.bug = false;
      const ask = async () => {
        const from = performance.now();
        for (let n = 0; n < 20; n++)
          expect(await p.how("add", { text: "a" }, "dead")).toBe("refused: died");
        return (performance.now() - from) / 20;
      };
      const few = await ask();
      await Promise.all(
        Array.from({ length: 3000 }, (_, n) => p.how("add", { text: "b" }, `more-${n}`)),
      );
      times[name] = { "1 message": few, "3,001 messages": await ask() };
      await closeAll();
    }
    writeFileSync(join(import.meta.dirname, "times.json"), `${JSON.stringify(times, null, 2)}\n`);
  }, 120_000);
});
