/**
 * Question 9, example. An Undo button that was good before the program was upgraded: is it still good after?
 * Made-up notes. Nothing is sent anywhere.
 */
import { describe, expect, it } from "vitest";

import { Notes, notesLayer } from "../../candidate2/pages.ts";
import { flat, folder, start } from "../../w-replace/kit.ts";
import { secondLayer } from "../../w-replace/notes2.ts";

const word = (how: string) => {
  const exit = JSON.parse(how);
  return exit._tag === "Success" ? flat(exit.value) : "FAILED";
};
const ids = async (p: Awaited<ReturnType<typeof start>>) =>
  ((await p.read("active")) as ReadonlyArray<{ id: number }>).map(({ id }) => id);

/** Two saves and an archive. The button for the archive is held. The program is then closed and opened again. */
const run = async (upgrade: boolean) => {
  const dir = folder();
  let p = await start(dir, Notes, notesLayer());
  await p.how("save", { text: "one" }, "m1");
  await p.how("save", { text: "two" }, "m2");
  await p.how("archive", { id: 1 }, "m3");
  const before = await ids(p);
  const button = await p.read("nextUndo");
  await p.kill();
  p = await start(
    dir,
    Notes,
    upgrade ? secondLayer({ notes: "migrate", undo: "keep", folds: "keep" }) : notesLayer(),
  );
  const fresh = await p.read("nextUndo");
  const undo = word(await p.how("undo", { edit: button.edit }, "m4"));
  const out = { before, undo, after: await ids(p), sameButton: flat(fresh) === flat(button) };
  await p.kill();
  return out;
};

describe("q9 example: a held Undo over an upgrade", () => {
  it("baseline: the same code opened again. The held button undoes the archive", async () => {
    expect(await run(false)).toEqual({
      before: [2],
      undo: `"undone"`,
      after: [1, 2],
      sameButton: true,
    });
  });
  // `it.fails`: the wanted behavior does not hold today. This line goes red the day it does.
  it.fails("wanted: the upgraded code (new state layout, Undo kept) undoes the archive with the held button", async () => {
    const out = await run(true);
    console.log("upgrade:", flat(out));
    expect(out.undo).toBe(`"undone"`);
    expect(out.after).toEqual([1, 2]);
  });
});
