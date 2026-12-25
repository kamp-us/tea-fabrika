/**
 * Q5. One library, a count of saves, in four shapes, on the same moves: a save, a save that is rejected after the
 * library wrote, the first message again, a write from a read, a reopen, a save whose handler dies after the library
 * wrote (it runs again at the next open), and an undo of the last save.
 */
import { afterEach, describe, expect, it } from "vitest";

import { fault, type Shape, Till, tillLayer } from "../state/Till.ts";
import { flat, folder, open, rows } from "./kit.ts";

afterEach(() => void (fault.die = false));
const moves = async (shape: Shape) => {
  const dir = folder();
  let p = await open(dir, Till, tillLayer(shape, dir));
  await p.ask("add", { text: "a", reject: false }, "m1");
  await p.how("add", { text: "b", reject: true }, "m2");
  const afterRejected = await p.read("count");
  await p.ask("add", { text: "a", reject: false }, "m1");
  const fromRead = flat(await p.tryRead("written"));
  const afterRead = await p.read("count");
  await p.kill();
  p = await open(dir, Till, tillLayer(shape, dir));
  fault.die = true;
  await p.how("add", { text: "c", reject: false }, "m3");
  await p.kill().catch(() => {});
  p = await open(dir, Till, tillLayer(shape, dir));
  await new Promise((resolve) => setTimeout(resolve, 300));
  const afterDeath = await p.read("count");
  const button = (await p.read("nextUndo")) as { edit: string };
  const undo = await p.ask("undo", { edit: button.edit });
  const result = {
    afterRejected,
    fromRead: fromRead.includes("CurrentStep") ? "fails when run" : fromRead,
    afterRead,
    afterDeath,
    undo,
    afterUndo: await p.read("count"),
    texts: ((await p.read("texts")) as ReadonlyArray<string>).join(","),
    firstStep: rows(dir, "steps/p").filter(({ type }) => type === "step")[0]!.size,
  };
  await p.kill();
  return result;
};
// What is true of a count that is kept with its step: it is the number of saves that were kept.
const kept = {
  afterRejected: 1,
  afterRead: 1,
  afterDeath: 2,
  undo: "undone",
  afterUndo: 1,
  texts: "a",
};

describe("the count is kept with the step that made it", () => {
  it("cell: the library makes a state of the kernel. A write from a read does not compile", async () => {
    expect(await moves("cell")).toEqual({ ...kept, fromRead: "0", firstStep: 489 });
  });
  it("slice, as tea does it: the library is pure and the author keeps its value. The same, and 18 bytes less", async () => {
    expect(await moves("slice")).toEqual({ ...kept, fromRead: "0", firstStep: 471 });
  });
  it("kv: a library that knows only Effect's KeyValueStore, on a store kept in the kernel. The same, 87 bytes more, and a write from a read compiles and fails when run", async () => {
    expect(await moves("kv")).toEqual({ ...kept, fromRead: "fails when run", firstStep: 576 });
  });
});

describe("control: the same Effect library on a durable KeyValueStore that is not the kernel's", () => {
  it("COUNTEREXAMPLE. Two saves were kept and the count says five: the rejected save counted, the read counted, the save that died counted twice, and the undo took back nothing", async () => {
    expect(await moves("file")).toEqual({
      afterRejected: 2,
      fromRead: "1",
      afterRead: 3,
      afterDeath: 5,
      undo: "undone",
      afterUndo: 5,
      texts: "a",
      firstStep: 365,
    });
  });
});

describe("Undo and a library's state", () => {
  it.each(["cell", "kv", "slice"] as const)(
    "%s: not named to Undo, every save is `Blocked, shared`. Named, it goes back with the save",
    async (shape) => {
      const dir = folder();
      const p = await open(dir, Till, tillLayer(shape, dir, false));
      await p.ask("add", { text: "a", reject: false });
      expect(await p.read("nextUndo")).toMatchObject({ _tag: "Blocked", reason: "shared" });
      await p.kill();
    },
  );
  it("file: Undo cannot see the count at all, so it says `Ready` and takes back half of the save", async () => {
    const dir = folder();
    const p = await open(dir, Till, tillLayer("file", dir, false));
    await p.ask("add", { text: "a", reject: false });
    expect(await p.read("nextUndo")).toMatchObject({ _tag: "Ready" });
    await p.kill();
  });
});
