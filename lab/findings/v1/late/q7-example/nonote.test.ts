/** Question 7: a read for a note that is not there answers a typed `NoNote`, not `null`. Made-up data. */
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { Notebook, NotebookLive } from "../../study/notes/maintainer/c2/notebook.ts";
import { open } from "../../study/notes/maintainer/c2/open.ts";
import { open as openProgram } from "../../test/kit.ts";

const dir = () => mkdtempSync(join(tmpdir(), "q7-example-"));

describe("q7: a read for a missing note", () => {
  it("at the host's port: a typed NoNote, and the words for a note that is there", async () => {
    const app = await open(dir());
    try {
      expect(await app.send("m1", "save", { text: "Buy tea" })).toEqual({
        ok: { id: 1, text: "Buy tea" },
      });
      expect(await app.read("words", { id: 1 })).toEqual({ ok: ["buy", "tea"] });
      expect(await app.read("words", { id: 99 })).toEqual({ failed: { tag: "NoNote", data: {} } });
    } finally {
      await app.close();
    }
  });

  it("at the program's own read: the gap, the answer is null", async () => {
    const p = await openProgram(dir(), Notebook, NotebookLive);
    try {
      const answer = await p.run((p.p.view as any)("read:words", { id: 99 }));
      expect(answer).toBe(null);
    } finally {
      await p.stop();
    }
  });
});
