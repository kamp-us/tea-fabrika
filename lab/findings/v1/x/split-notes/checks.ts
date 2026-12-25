/** The checks of the change "edit a note", the same for both builds. They use the port and nothing else. */
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

import { describe, expect, it } from "vitest";

import { playAcross } from "../../study/notes/client/run.ts";
import type { Open } from "../../study/port.ts";

const newDir = () => fs.mkdtempSync(path.join(os.tmpdir(), "split-notes-"));
const tag = (reply: unknown) => (reply as { failed?: { tag?: string } }).failed?.tag;

export const editChecks = (name: string, before: Open, after: Open) =>
  describe(`edit a note, ${name}`, () => {
    for (const n of [0, 1, 3, 5, 8, 13, 21, 28])
      it(`the unchanged client, swap after step ${n}`, async () => {
        expect((await playAcross(before, after, n)).first).toBe(null);
      });

    it("control: with no edit, Brief matches as before", async () => {
      const app = await after(newDir());
      await app.send("s1", "save", { text: "see a.ts" });
      await app.send("c", "connect", {});
      expect(await app.send("m1", "changed", { path: "a.ts" })).toEqual({
        ok: { path: "a.ts", notes: [1] },
      });
      await app.close();
    });

    it("an edit changes the text, and search, notes and Brief see the new text", async () => {
      const app = await after(newDir());
      await app.send("s1", "save", { text: "see a.ts" });
      await app.send("c", "connect", {});
      await app.send("m1", "changed", { path: "a.ts" });
      // The smallest input that broke the first builds' way to hear: an edit keeps the count of notes.
      expect(await app.send("e1", "edit", { id: 1, text: "see b.ts" })).toEqual({
        ok: { id: 1, text: "see b.ts" },
      });
      expect(await app.read("notes")).toEqual({ ok: [{ id: 1, text: "see b.ts" }] });
      expect(await app.read("search", { word: "b.ts" })).toEqual({ ok: [1] });
      expect(await app.send("m2", "changed", { path: "a.ts" })).toEqual({
        ok: { path: "a.ts", notes: [] },
      });
      expect(await app.send("m3", "changed", { path: "b.ts" })).toEqual({
        ok: { path: "b.ts", notes: [1] },
      });
      expect(await app.events()).toEqual([
        { tag: "saved", data: { id: 1 } },
        { tag: "matched", data: { path: "a.ts", notes: [1] } },
        { tag: "edited", data: { id: 1 } },
        { tag: "matched", data: { path: "a.ts", notes: [] } },
        { tag: "matched", data: { path: "b.ts", notes: [1] } },
      ]);
      await app.close();
    });

    it("a refused edit keeps nothing and announces nothing", async () => {
      const app = await after(newDir());
      await app.send("s1", "save", { text: "one" });
      expect(tag(await app.send("e1", "edit", { id: 7, text: "x" }))).toBe("NoNote");
      expect(tag(await app.send("e2", "edit", { id: 1, text: "  " }))).toBe("Empty");
      expect(await app.read("notes")).toEqual({ ok: [{ id: 1, text: "one" }] });
      expect(await app.events()).toEqual([{ tag: "saved", data: { id: 1 } }]);
      await app.close();
    });

    it("the same edit sent again, and a reopen in the middle", async () => {
      const app = await after(newDir());
      await app.send("s1", "save", { text: "see a.ts" });
      await app.send("c", "connect", {});
      const first = await app.send("e1", "edit", { id: 1, text: "see b.ts" });
      await app.send("e2", "edit", { id: 1, text: "see c.ts" });
      await app.reopen();
      // The first edit again: the first reply, and the later edit still stands.
      expect(await app.send("e1", "edit", { id: 1, text: "see b.ts" })).toEqual(first);
      expect(await app.read("notes")).toEqual({ ok: [{ id: 1, text: "see c.ts" }] });
      const m = await app.send("m1", "changed", { path: "c.ts" });
      expect(m).toEqual({ ok: { path: "c.ts", notes: [1] } });
      await app.send("e3", "edit", { id: 1, text: "none" });
      await app.reopen();
      // A lost reply: `changed` again after a later edit gives the first reply and no new announcement.
      expect(await app.send("m1", "changed", { path: "c.ts" })).toEqual(m);
      expect(await app.events()).toEqual([
        { tag: "saved", data: { id: 1 } },
        { tag: "edited", data: { id: 1 } },
        { tag: "edited", data: { id: 1 } },
        { tag: "matched", data: { path: "c.ts", notes: [1] } },
        { tag: "edited", data: { id: 1 } },
      ]);
      await app.close();
    });

    it("a record from before the change: old matches keep their place, and an edit is heard", async () => {
      const dir = newDir();
      const old = await before(dir);
      await old.send("s1", "save", { text: "see a.ts" });
      await old.send("c", "connect", {});
      await old.send("m1", "changed", { path: "a.ts" });
      await old.send("s2", "save", { text: "also a.ts" });
      await old.close();
      const app = await after(dir);
      // An old message again, on the new code.
      expect(await app.send("m1", "changed", { path: "a.ts" })).toEqual({
        ok: { path: "a.ts", notes: [1] },
      });
      await app.send("e1", "edit", { id: 2, text: "nothing" });
      expect(await app.send("m2", "changed", { path: "a.ts" })).toEqual({
        ok: { path: "a.ts", notes: [1] },
      });
      expect(await app.events()).toEqual([
        { tag: "saved", data: { id: 1 } },
        { tag: "matched", data: { path: "a.ts", notes: [1] } },
        { tag: "saved", data: { id: 2 } },
        { tag: "edited", data: { id: 2 } },
        { tag: "matched", data: { path: "a.ts", notes: [1] } },
      ]);
      await app.close();
    });
  });
