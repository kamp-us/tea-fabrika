/** Cut 4: outputs as reads with an empty payload. What the same caller sees. */
import { describe, expect, it } from "vitest";

import { folder, open, rows } from "../../test/kit.ts";
import { Notes, NotesLive } from "./pages-nooutputs.ts";

describe("no `outputs`: each one is a read with an empty payload", () => {
  it("runs on candidate 2 as it is, and a read is still no step", async () => {
    const dir = folder();
    const p = await open(dir, Notes, NotesLive);
    const query = (tag: string) =>
      p.run((p.p.view as any)(`read:${tag}`, undefined)) as Promise<any>;
    await p.ask("save", { text: "buy milk" });
    const before = rows(dir, "steps/p").length;
    expect(await query("active")).toMatchObject([{ id: 1 }]);
    expect(await p.ask("undo", { edit: (await query("nextUndo")).edit })).toBe("undone");
    expect(await query("active")).toEqual([]);
    expect(rows(dir, "steps/p").length).toBe(before + 1);
    await p.kill();
  });

  it('LOST: the same caller. `read("active")` finds nothing by that name, and the contract\'s `outputs` is empty', async () => {
    const p = await open(folder(), Notes, NotesLive);
    expect(await p.tryRead("active")).toMatch(/^FAILED/);
    expect(Object.keys(Notes.declaration.outputs)).toEqual([]);
    expect([...Notes.declaration.reads!.requests.keys()]).toEqual([
      "active",
      "nextUndo",
      "nextRedo",
    ]);
    await p.kill();
  });
});
