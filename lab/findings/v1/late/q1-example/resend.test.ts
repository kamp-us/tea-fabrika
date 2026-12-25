/**
 * Late probe q1-example. A `changed` reply is lost, the notebook changes, and the same message is sent again.
 * The spec has no edit input, so "a note was edited" is played as the only change there is: one more `save`
 * whose text also holds the path. Made-up data, temp folders, nothing sent outside.
 */
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { open as c2 } from "../../study/notes/c2/open.ts";
import { open as rival } from "../../study/notes/rival/open.ts";

describe("a lost Brief reply is sent again after the notebook changed", () => {
  for (const [name, open] of [
    ["candidate 2", c2],
    ["the rival", rival],
  ] as const)
    it(name, async () => {
      const app = await open(mkdtempSync(join(tmpdir(), "late-q1-")));
      try {
        await app.send("m1", "save", { text: "see src/a.ts" });
        await app.send("m2", "connect", {});
        const first = await app.send("m3", "changed", { path: "src/a.ts" });
        expect(first).toEqual({ ok: { path: "src/a.ts", notes: [1] } });
        // The reply is lost. Before the resend the notebook changes, and the program is killed and opened again.
        await app.send("m4", "save", { text: "also src/a.ts" });
        await app.reopen();
        const notesBefore = await app.read("notes");
        const eventsBefore = await app.events();

        const again = await app.send("m3", "changed", { path: "src/a.ts" });

        expect(again).toEqual(first);
        expect(await app.read("notes")).toEqual(notesBefore);
        expect((notesBefore as { ok: unknown[] }).ok.length).toBe(2);
        expect(await app.events()).toEqual(eventsBefore);
        expect(eventsBefore.filter((one) => one.tag === "matched").length).toBe(1);
        // A new message does see the changed notebook, so the old reply was kept, not computed again.
        const fresh = await app.send("m5", "changed", { path: "src/a.ts" });
        expect(fresh).toEqual({ ok: { path: "src/a.ts", notes: [1, 2] } });
      } finally {
        await app.close();
      }
    });
});
