/**
 * Follow-up to question 9. After a rename with `renamedFrom`, a held Undo answers `changed`.
 * Does it fail safe? Read every output before and after the held Undo and compare.
 * Two notes, one archived and one not, so an empty list cannot hide a lost note.
 */
import { expect, it } from "vitest";

import { Notes, notesLayer } from "../../candidate2/pages.ts";
import { flat, folder, start } from "../../w-replace/kit.ts";
import { renamed } from "./renamed.ts";

const seen = async (p: any) => ({
  active: flat(await p.tryRead("active")),
  nextUndo: flat(await p.tryRead("nextUndo")),
  trail: flat(await p.tryRead("trail")),
  behind: flat(await p.tryRead("behind")),
});

it("renamed state: the held Undo changes nothing that can be read", async () => {
  const dir = folder();
  let p = await start(dir, Notes, notesLayer());
  await p.how("save", { text: "buy milk" }, "m1");
  await p.how("save", { text: "call home" }, "m2");
  await p.how("archive", { id: 1 }, "m3");
  const button = await p.read("nextUndo");
  await p.kill();
  p = await start(dir, Notes, renamed("book"));
  const before = await seen(p);
  const undo = await p.how("undo", { edit: button.edit }, "m4");
  const after = await seen(p);
  await p.kill();
  expect(JSON.parse(undo)).toMatchObject({ _tag: "Success", value: "changed" });
  expect(after).toEqual(before);
  expect(before.active).toContain("call home");
});
