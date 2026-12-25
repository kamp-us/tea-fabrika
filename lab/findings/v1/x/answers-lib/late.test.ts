/** The second form where it differs from the first, and the open that the first form can no longer do. */
import { Schema } from "effect";
import { afterEach, describe, expect, it } from "vitest";

import { State } from "../join2/kernel/index.ts";
import { type Change, first, later } from "../reply-ways/versions.ts";
import { bug, clean, copyOf, type Desk, fresh, Hold, open } from "./kit.ts";

afterEach(clean);
const ada: Hold = { room: "a", hour: 9, who: "ada" };
const ben: Hold = { ...ada, who: "ben" };
const at = (hour: number): Hold => ({ ...ada, hour });
const late = { late: true } as const;
const died = { fails: "StepRefused", reason: expect.stringMatching(/^died/) };
const replay = (desk: Desk, place: number) => desk.run<any>(desk.process.replay(place));
/** 700 answers of 3,000 characters: about 2 MB, more than one entry may hold. */
const fill = async (dir: string, setting: { late?: true }) => {
  const desk = await open(dir, first, setting);
  const big: Hold = { room: "a", hour: 0, who: "x".repeat(3000) };
  for (let n = 0; n < 700; n += 50)
    await Promise.all(Array.from({ length: 50 }, (_, i) => desk.door(`m${n + i}`, big)));
  await desk.stop();
  return big;
};

describe("a migration of more answers than one entry may hold", () => {
  it("the first form: the program cannot be opened by the later version, nor with a new name for the input", async () => {
    const dir = fresh();
    await fill(dir, {});
    const words = /more than one entry may hold/;
    await expect(open(dir, later["a changed type"])).rejects.toThrow(words);
    await expect(open(dir, first, { renamed: "book" })).rejects.toThrow(words);
  });
  it("the second form: it opens, and an old id has its answer in the new shape", async () => {
    const dir = fresh();
    const big = await fill(dir, late);
    const next = await open(dir, later["a changed type"], late);
    expect(await next.door("m0", big)).toEqual({ ok: { ...big, hour: "0:00" } });
    expect(await next.door("m699", big)).toEqual({ ok: { ...big, hour: "0:00" } });
  });
});

describe("a declared failure is kept", () => {
  it("nothing else of its step is, and the door gives it after a repeat and a reopen", async () => {
    const dir = fresh();
    let desk = await open(dir, first, late);
    await desk.door("m1", ada);
    for (const _ of [1, 2]) {
      expect(await desk.door("m2", ben)).toEqual({ fails: "Taken", by: "ada" });
      expect(await desk.kept("m2")).toEqual({
        input: "claim",
        version: 0,
        failure: { _tag: "Taken", by: "ada" },
      });
      expect(await desk.holds()).toEqual([ada]);
      await desk.stop();
      desk = await open(dir, first, late);
    }
  });
  it("died, replayed, and the replay fails as declared: the old id is told the failure", async () => {
    const desk = await open(fresh(), first, late);
    bug.on = true;
    expect(await desk.door("m1", ada)).toEqual(died);
    bug.on = false;
    await desk.door("m2", ben);
    await replay(desk, 1);
    expect(await desk.door("m1", ada)).toEqual({ fails: "Taken", by: "ben" });
  });
});

describe("the same as the first form", () => {
  it("died, replayed well, reopened: the answer, and the work once", async () => {
    const dir = fresh();
    let desk = await open(dir, first, late);
    bug.on = true;
    await desk.door("m1", ada);
    bug.on = false;
    await replay(desk, 1);
    await desk.stop();
    desk = await open(dir, first, late);
    expect(await desk.door("m1", ada)).toEqual({ ok: ada });
    expect(await desk.holds()).toEqual([ada]);
  });
  it("an undone step keeps its answer, and a copy knows the old id", async () => {
    const dir = fresh();
    const desk = await open(dir, first, late);
    await desk.door("m1", ada);
    await desk.door("u1", {}, "undo");
    expect(await desk.holds()).toEqual([]);
    expect(await desk.door("m1", ada)).toEqual({ ok: ada });
    await desk.stop();
    const copy = await open(copyOf(dir), first, late);
    expect(await copy.door("m1", ada)).toEqual({ ok: ada });
  });
  it("clearing: the last two stay, answers and failures alike", async () => {
    const desk = await open(fresh(), first, { late: true, last: 2 });
    await desk.door("m1", ada);
    await desk.door("m2", ben);
    await desk.door("m3", at(10));
    await desk.door("m4", { ...at(10), who: "ben" });
    const kept = await Promise.all(["m1", "m2", "m3", "m4"].map((id) => desk.kept(id)));
    expect(kept.map((one) => one !== null)).toEqual([false, false, true, true]);
    expect(await desk.door("m1", ada)).toEqual({ fails: "AnswerLost", id: "m1", ran: "yes" });
    // Cleared, a failure is the kernel's to tell.
    expect(await desk.door("m2", ben)).toEqual({ fails: "Taken", by: "ada" });
  });
});

describe("versions", () => {
  it("going back to the first version works. Its own answers are good, and the later one's are lost by name", async () => {
    const dir = fresh();
    const old = await open(dir, first, late);
    await old.door("m1", ada);
    await old.stop();
    const next = await open(dir, later["a changed type"], late);
    await next.door("m2", at(10));
    await next.stop();
    const back = await open(dir, first, late);
    expect(await back.door("m1", ada)).toEqual({ ok: ada });
    expect(await back.door("m2", at(10))).toEqual({ fails: "AnswerLost", id: "m2", ran: "yes" });
  });
  it("the input has a new name", async () => {
    const dir = fresh();
    const old = await open(dir, first, late);
    await old.door("m1", ada);
    await old.stop();
    const next = await open(dir, first, { late: true, renamed: "book" });
    expect(await next.door("m1", ada, "book")).toEqual({ ok: ada });
  });
  it("the trap of a late migration: shape first and migration later. The answer in between is lost by name, not false", async () => {
    const dir = fresh();
    for (const [n, migrations] of [
      [0, true],
      [1, false],
    ] as const) {
      const version = n === 0 ? first : later["a changed type"];
      const desk = await open(dir, version, { late: true, migrations });
      await desk.door(`m${n}`, at(9 + n));
      await desk.stop();
    }
    const desk = await open(dir, later["a changed type"], late);
    expect(await desk.door("m0", at(9))).toEqual({ ok: { ...at(9), hour: "9:00" } });
    expect(await desk.door("m1", at(10))).toEqual({ fails: "AnswerLost", id: "m1", ran: "yes" });
  });
  it.fails("wanted: the same trap for another meaning does not give a false answer", async () => {
    const dir = fresh();
    const minutes = "the same type with another meaning" satisfies Change;
    const between = await open(dir, later[minutes], { late: true, migrations: false });
    expect(await between.door("m1", ada)).toEqual({ ok: { ...ada, hour: 540 } });
    await between.stop();
    const desk = await open(dir, later[minutes], late);
    expect(await desk.door("m1", ada)).toEqual({ ok: { ...ada, hour: 540 } });
  });
  it("two migrations in a row", async () => {
    const dir = fresh();
    const old = await open(dir, first, late);
    await old.door("m1", ada);
    await old.stop();
    const Text = Schema.Struct({ ...Hold.fields, hour: Schema.String });
    const claim = {
      1: State.migration(Hold, (hold) => ({ ...hold, hour: `${hold.hour}:00` })),
      2: State.migration(Text, (hold) => ({ ...hold, hour: `at ${hold.hour}` })),
    };
    const next = await open(dir, later["a changed type"], { late: true, migrations: { claim } });
    expect(await next.door("m1", ada)).toEqual({ ok: { ...ada, hour: "at 9:00" } });
  });
});

describe("the cells that were left", () => {
  it("a preview: an id sent to it is unknown to the original, which runs it", async () => {
    const dir = fresh();
    const desk = await open(dir, first, late);
    await desk.door("m1", ada);
    await desk.stop();
    const preview = await open(copyOf(dir), later["a changed type"], late);
    const original = await open(dir, first, late);
    expect(await preview.door("m1", ada)).toEqual({ ok: { ...ada, hour: "9:00" } });
    await preview.door("m2", at(10));
    expect(await original.kept("m2")).toBe(null);
    expect(await original.door("m2", at(10))).toEqual({ ok: at(10) });
  });
  it("added to a record that has answers: an old id is told that it ran, an old failure is the kernel's to tell", async () => {
    const dir = fresh();
    const old = await open(dir, first, { library: false });
    await old.kernel("m1", ada);
    await old.kernel("m2", ben);
    await old.stop();
    const next = await open(dir, first, late);
    expect(await next.door("m1", ada)).toEqual({ fails: "AnswerLost", id: "m1", ran: "yes" });
    expect(await next.door("m2", ben)).toEqual({ fails: "Taken", by: "ada" });
  });
  it.fails("wanted: died, replayed well and then cleared is not told `died`", async () => {
    const desk = await open(fresh(), first, { late: true, last: 1 });
    bug.on = true;
    await desk.door("m1", ada);
    bug.on = false;
    await replay(desk, 1);
    await desk.door("m2", at(10));
    expect(await desk.holds()).toHaveLength(2);
    expect(await desk.door("m1", ada)).not.toEqual(died);
  });
  it.fails("wanted, the first form: another meaning shipped first and migrated later gives no false answer", async () => {
    const dir = fresh();
    const minutes = "the same type with another meaning" satisfies Change;
    const between = await open(dir, later[minutes], { migrations: false });
    expect(await between.door("m1", ada)).toEqual({ ok: { ...ada, hour: 540 } });
    await between.stop();
    const desk = await open(dir, later[minutes]);
    expect(await desk.door("m1", ada)).toEqual({ ok: { ...ada, hour: 540 } });
  });
});
