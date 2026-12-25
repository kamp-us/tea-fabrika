/** Deletion 2, taken to its end: every library of Notes is a slice, Undo too. The caller is candidate 2's. */
import { describe, expect, it } from "vitest";

import { Notes as Candidate2, notesLayer } from "../../candidate2/pages.ts";
import { flat, folder, open, rows, said } from "../../test/kit.ts";
import { Notes } from "./pages.ts";
import { NotesSlices } from "./slices.ts";

const start = async (
  dir: string,
  program: Parameters<typeof open>[1],
  layer: Parameters<typeof open>[2],
) => {
  const p = await open(dir, program, layer);
  return {
    ...p,
    query: (tag: string, payload: unknown) =>
      p.run((p.p.view as any)(`read:${tag}`, payload)) as Promise<any>,
  };
};

describe("no watcher hook at all: Undo, Audit and Search as slices", () => {
  it("the control of candidate 2 passes: answers, a typed failure, an event, Undo by button over a reopen, Search after an undo, and the trail", async () => {
    const dir = folder();
    let p = await start(dir, Notes, NotesSlices);
    await p.ask("save", { text: "buy milk" });
    expect(flat(await p.how("archive", { id: 9 }))).toContain("Missing");
    await p.ask("archive", { id: 1 });
    expect(await p.query("find", { word: "milk" })).toEqual([]);
    const button = await p.read("nextUndo");
    await p.kill();
    p = await start(dir, Notes, NotesSlices);
    expect(await p.ask("undo", { edit: button.edit })).toBe("undone");
    expect(await p.query("find", { word: "milk" })).toEqual([1]);
    expect(
      ((await p.read("trail")).lines as ReadonlyArray<{ name: string }>).map(({ name }) => name),
    ).toEqual(["save", "archive", "undo"]);
    expect(said(dir, "p")).toEqual([{ saved: { id: 1 } }]);
    // A held button that is stale is still refused.
    await p.ask("save", { text: "eggs" });
    expect(await p.ask("undo", { edit: button.edit })).toBe("changed");
    await p.kill();
  });

  it("LOST: the size of the record. A slice has no patches, so each edit stores the whole list twice. 30 saves, in bytes of steps", async () => {
    const bytes = async (
      program: Parameters<typeof open>[1],
      layer: Parameters<typeof open>[2],
    ) => {
      const dir = folder();
      const p = await start(dir, program, layer);
      for (let i = 0; i < 30; i++) await p.ask("save", { text: `note number ${i}` });
      const last = rows(dir, "steps/p").at(-1)!.size as number;
      await p.kill();
      return last;
    };
    const watcher = await bytes(Candidate2, notesLayer(["undo", "audit"]));
    const slices = await bytes(Notes, NotesSlices);
    console.log(`the 30th save, bytes of its step: watcher ${watcher}, slices ${slices}`);
    expect(slices).toBeGreaterThan(watcher);
  });
});
