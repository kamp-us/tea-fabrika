/** What the library does where the ten rows do not look. */
import { writeFileSync } from "node:fs";
import { join } from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { first, later } from "../reply-ways/versions.ts";
import { bug, clean, copyOf, type Desk, fresh, type Hold, open } from "./kit.ts";

afterEach(clean);
const ada: Hold = { room: "a", hour: 9, who: "ada" };
const ben: Hold = { ...ada, who: "ben" };
const at = (hour: number): Hold => ({ ...ada, hour });
const died = { fails: "StepRefused", reason: expect.stringMatching(/^died/) };
const replay = (desk: Desk, place: number) => desk.run<any>(desk.process.replay(place));

describe("control", () => {
  it("the first answer, a repeat and a repeat after a reopen are the same, and the work is done once", async () => {
    const dir = fresh();
    let desk = await open(dir, first);
    for (const _ of [1, 2]) expect(await desk.door("m1", ada)).toEqual({ ok: ada });
    await desk.stop();
    desk = await open(dir, first);
    expect(await desk.door("m1", ada)).toEqual({ ok: ada });
    expect(await desk.holds()).toEqual([ada]);
  });
  it("the same id with another content is still a defect, and not the kept answer", async () => {
    const desk = await open(fresh(), first);
    await desk.door("m1", ada);
    expect(await desk.door("m1", ben)).toHaveProperty("defect");
  });
  it("an input with no reply", async () => {
    const desk = await open(fresh(), first);
    for (const _ of [1, 2])
      expect(await desk.door("n1", { text: "x" }, "note")).toEqual({ ok: undefined });
    expect(await desk.kept("n1", "note")).toEqual({ reply: null });
  });
});

describe("a message that died and was replayed well", () => {
  it("the door gives the answer, the kernel says refused, also after a reopen", async () => {
    const dir = fresh();
    let desk = await open(dir, first);
    bug.on = true;
    expect(await desk.door("m1", ada)).toEqual(died);
    bug.on = false;
    expect(await replay(desk, 1)).toMatchObject({ _tag: "step" });
    for (const _ of [1, 2]) {
      expect(await desk.kernel("m1", ada)).toEqual(died);
      expect(await desk.door("m1", ada)).toEqual({ ok: ada });
      expect(await desk.holds()).toEqual([ada]);
      await desk.stop();
      desk = await open(dir, first);
    }
  });
  it("replayed, and the replay fails as declared: the door still says died", async () => {
    const desk = await open(fresh(), first);
    bug.on = true;
    await desk.door("m1", ada);
    bug.on = false;
    await desk.door("m2", ben);
    expect(await replay(desk, 1)).toMatchObject({ _tag: "failed" });
    // The truth is `Taken { by: "ben" }`. The state cannot hold it, so the kernel's first word stands.
    expect(await desk.door("m1", ada)).toEqual(died);
  });
});

describe("a declared failure", () => {
  it("nothing is kept for it, and the kernel's saved failure is what the door gives", async () => {
    const desk = await open(fresh(), first);
    await desk.door("m1", ada);
    for (const _ of [1, 2])
      expect(await desk.door("m2", ben)).toEqual({ fails: "Taken", by: "ada" });
    expect(await desk.kept("m2")).toBe(null);
  });
});

describe("a step that was undone", () => {
  it("the answer stays, as the kernel's does, and the work is not there", async () => {
    const desk = await open(fresh(), first);
    await desk.door("m1", ada);
    expect(await desk.door("u1", {}, "undo")).toEqual({ ok: undefined });
    expect(await desk.holds()).toEqual([]);
    expect(await desk.kernel("m1", ada)).toEqual({ ok: ada });
    // True of the past. A caller who reads it as "it is there now" is wrong through either way.
    expect(await desk.door("m1", ada)).toEqual({ ok: ada });
  });
});

describe("a copy and a preview", () => {
  it("both know the old id. An id sent to the preview is unknown to the original, which runs it", async () => {
    const dir = fresh();
    const desk = await open(dir, first);
    await desk.door("m1", ada);
    await desk.stop();
    const preview = await open(copyOf(dir), later["a changed type"]);
    const original = await open(dir, first);
    expect(await preview.door("m1", ada)).toEqual({ ok: { ...ada, hour: "9:00" } });
    expect(await original.door("m1", ada)).toEqual({ ok: ada });
    expect(await preview.door("m2", at(10))).toEqual({ ok: { ...at(10), hour: "10:00" } });
    expect(await original.kept("m2")).toBe(null);
    expect(await original.door("m2", { ...at(10), who: "ben" })).toEqual({
      ok: { ...at(10), who: "ben" },
    });
  });
});

describe("versions", () => {
  it("going back to the first version after a migration is refused", async () => {
    const dir = fresh();
    const old = await open(dir, first);
    await old.door("m1", ada);
    await old.stop();
    await (await open(dir, later["a changed type"])).stop();
    await expect(open(dir, first)).rejects.toThrow(/version 1, and this code knows 0/);
  });
  it("the input has a new name: the answers move along", async () => {
    const dir = fresh();
    const old = await open(dir, first);
    await old.door("m1", ada);
    await old.stop();
    const next = await open(dir, first, { renamed: "book" });
    expect(await next.door("m1", ada, "book")).toEqual({ ok: ada });
    expect(await next.kept("m1", "book")).toEqual({ reply: ada });
  });
  it("added to a record that has answers already: the old id is told that it ran, and nothing false", async () => {
    const dir = fresh();
    const old = await open(dir, first, { library: false });
    await old.kernel("m1", ada);
    await old.stop();
    const next = await open(dir, first);
    expect(await next.door("m1", ada)).toEqual({ fails: "AnswerLost", id: "m1", ran: "yes" });
    expect(await next.kernel("m1", ada)).toEqual({ ok: ada });
  });
  it("taken out of the program again: the open is refused until the author retires the names", async () => {
    const dir = fresh();
    const old = await open(dir, first);
    await old.door("m1", ada);
    await old.stop();
    await expect(open(dir, first, { library: false })).rejects.toThrow(/answers\/claim/);
  });
});

describe("clearing old answers", () => {
  it("keeps the last three, and a cleared id is told that it ran", async () => {
    const dir = fresh();
    let desk = await open(dir, first, { last: 3 });
    for (const n of [1, 2, 3, 4, 5]) await desk.door(`m${n}`, at(n));
    await desk.stop();
    desk = await open(dir, first, { last: 3 });
    const kept = await Promise.all([1, 2, 3, 4, 5].map((n) => desk.kept(`m${n}`)));
    expect(kept.map((one) => one !== null)).toEqual([false, false, true, true, true]);
    expect(await desk.door("m1", at(1))).toEqual({ fails: "AnswerLost", id: "m1", ran: "yes" });
    expect(await desk.door("m5", at(5))).toEqual({ ok: at(5) });
    expect((await desk.holds()).length).toBe(5);
  });
  it.fails("wanted: a message that died, was replayed well and then cleared is not told `died`", async () => {
    const desk = await open(fresh(), first, { last: 1 });
    bug.on = true;
    await desk.door("m1", ada);
    bug.on = false;
    await replay(desk, 1);
    await desk.door("m2", at(10));
    expect(await desk.holds()).toHaveLength(2);
    expect(await desk.door("m1", ada)).not.toEqual(died);
  });
});

describe("size", () => {
  const big = (n: number): Hold => ({ room: "a", hour: 0, who: "x".repeat(n) });
  it("the reply is in the record twice, so the largest reply is half as large", async () => {
    const largest = async (library: boolean) => {
      const desk = await open(fresh(), first, { library });
      let [low, high] = [1_000, 4_000_000];
      while (high - low > 1_000) {
        const middle = Math.floor((low + high) / 2);
        const got = await desk.kernel(`b${middle}`, big(middle));
        if ("ok" in got) low = middle;
        else {
          expect(got).toEqual({ fails: "StepRefused", reason: "too big" });
          high = middle;
        }
      }
      return low;
    };
    const [without, with_] = [await largest(false), await largest(true)];
    writeFileSync(
      join(import.meta.dirname, "largest.json"),
      `${JSON.stringify({ "largest reply, no library (characters)": without, "largest reply, library": with_ })}\n`,
    );
    expect(without / with_).toBeGreaterThan(1.9);
  });
});
