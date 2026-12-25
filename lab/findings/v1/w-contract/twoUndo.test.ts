/** Two Undo libraries on one page, each behind a prefix. */
import { expect, it } from "vitest";

import { folder, start } from "../w-replace/kit.ts";
import { Desk, DeskLive } from "./twoUndo.ts";

it("each side undoes its own edits, across a kill, and the caller says which by the prefix", async () => {
  const dir = folder();
  let p = await start(dir, Desk, DeskLive);
  await p.ask("put", { side: "left", text: "l1" });
  await p.ask("put", { side: "right", text: "r1" });
  await p.ask("put", { side: "left", text: "l2" });
  await p.kill();
  p = await start(dir, Desk, DeskLive);
  const right = await p.read("right.nextUndo");
  expect(right._tag).toBe("Ready");
  expect(await p.ask("right.undo", { edit: right.edit })).toBe("undone");
  expect([await p.read("left"), await p.read("right")]).toEqual([["l1", "l2"], []]);
  const left = await p.read("left.nextUndo");
  expect(await p.ask("left.undo", { edit: left.edit })).toBe("undone");
  expect(await p.read("left")).toEqual(["l1"]);
  // The right side's edit is not the left side's: the wrong side says so and changes nothing.
  const redo = await p.read("right.nextRedo");
  expect(await p.how("left.redo", { edit: redo.edit })).toContain("changed");
  expect(await p.ask("right.redo", { edit: redo.edit })).toBe("redone");
  expect([await p.read("left"), await p.read("right")]).toEqual([["l1"], ["r1"]]);
  await p.kill();
});
