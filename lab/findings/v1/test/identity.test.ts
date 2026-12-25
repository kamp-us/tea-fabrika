/**
 * Q3. A button holds the name of one edit. Two ways to name it are compared on the same moves:
 * `place`, the place of the step in its process's record (the sixteenth findings), and
 * `origin`, a mark of the history, the place, and a mark of what the edit changed.
 */
import { cpSync } from "node:fs";

import { describe, expect, it } from "vitest";

import { Notes, notesLayer } from "../Notes.ts";
import { folder, open } from "./kit.ts";

const ways = ["place", "origin"] as const;
const book = (dir: string, way: (typeof ways)[number], id = "p") =>
  open(dir, Notes, notesLayer({ identity: way }), id);
const texts = async (p: Awaited<ReturnType<typeof book>>) =>
  ((await p.read("active")) as ReadonlyArray<{ text: string }>).map(({ text }) => text).join(",");
const button = async (p: Awaited<ReturnType<typeof book>>, output = "nextUndo") =>
  (await p.read(output)) as { _tag: string; edit: string; of: string };

describe("control: one notebook", () => {
  it.each(ways)(
    "%s: a button works after a restart, and an old button says `changed`",
    async (way) => {
      const dir = folder();
      let p = await book(dir, way);
      await p.ask("save", { text: "a" });
      const first = await button(p);
      await p.kill();
      p = await book(dir, way);
      await p.ask("save", { text: "b" });
      expect(await p.ask("undo", { edit: first.edit })).toBe("changed");
      expect(await texts(p)).toBe("a,b");
      expect(await p.ask("undo", { edit: (await button(p)).edit })).toBe("undone");
      expect(await texts(p)).toBe("a");
      await p.kill();
    },
  );
});

describe("two notebooks", () => {
  it("place: a button of notebook A, sent to notebook B, takes back B's edit. THE SMALLEST COUNTEREXAMPLE: two notebooks, one save in each, one click", async () => {
    const dir = folder();
    const a = await book(dir, "place", "a");
    const b = await book(dir, "place", "b");
    await a.ask("save", { text: "mine" });
    await b.ask("save", { text: "yours" });
    const held = await button(a);
    expect(await b.ask("undo", { edit: held.edit })).toBe("undone");
    expect(await texts(b)).toBe("");
    expect(await texts(a)).toBe("mine");
    await a.kill();
    await b.kill();
  });

  it("origin: the same click is refused as `changed`, and B keeps its note", async () => {
    const dir = folder();
    const a = await book(dir, "origin", "a");
    const b = await book(dir, "origin", "b");
    await a.ask("save", { text: "mine" });
    await b.ask("save", { text: "yours" });
    const held = await button(a);
    expect(await b.ask("undo", { edit: held.edit })).toBe("changed");
    expect(await texts(b)).toBe("yours");
    // Even when both notebooks hold the same text at the same place.
    const c = await book(dir, "origin", "c");
    await c.ask("save", { text: "mine" });
    expect(await c.ask("undo", { edit: held.edit })).toBe("changed");
    expect(await texts(c)).toBe("mine");
    for (const p of [a, b, c]) await p.kill();
  });
});

describe("replacement", () => {
  it.each(ways)(
    "%s: the code is replaced in place and the record stays. The button still names its edit",
    async (way) => {
      const dir = folder();
      let p = await book(dir, way);
      await p.ask("save", { text: "a" });
      const held = await button(p);
      await p.kill();
      // The other way to name an edit stands for new code over the same record.
      p = await book(dir, way === "place" ? "origin" : "place");
      const now = await button(p);
      expect(now.edit).toBe(held.edit);
      expect(await p.ask("undo", { edit: held.edit })).toBe("undone");
      await p.kill();
    },
  );

  it("a notebook is thrown away and made again with the same saves. place: the old button takes back the new note. origin: `changed`", async () => {
    const seen: Record<string, string> = {};
    for (const way of ways) {
      let p = await book(folder(), way);
      await p.ask("save", { text: "a" });
      const held = await button(p);
      await p.kill();
      p = await book(folder(), way);
      await p.ask("save", { text: "a" });
      seen[way] = `${await p.ask("undo", { edit: held.edit })}: ${await texts(p)}`;
      await p.kill();
    }
    expect(seen).toEqual({ place: "undone: ", origin: "changed: a" });
  });
});

describe("a copy of the record", () => {
  it.each(ways)(
    "%s: a button made before the copy works in the copy, on the copy alone. Both name the same edit, and that is right",
    async (way) => {
      const dir = folder();
      let p = await book(dir, way);
      await p.ask("save", { text: "a" });
      const held = await button(p);
      await p.kill();
      const other = folder();
      cpSync(dir, other, { recursive: true });
      const copy = await book(other, way);
      expect(await copy.ask("undo", { edit: held.edit })).toBe("undone");
      p = await book(dir, way);
      expect(await texts(p)).toBe("a");
      expect(await texts(copy)).toBe("");
      await p.kill();
      await copy.kill();
    },
  );

  it("the two go apart after the copy. place: a button of the one takes back another edit in the other. origin: `changed`, unless both made the very same change at the same place", async () => {
    const seen: Record<string, string> = {};
    for (const way of ways) {
      const dir = folder();
      let p = await book(dir, way);
      await p.ask("save", { text: "a" });
      await p.kill();
      const other = folder();
      cpSync(dir, other, { recursive: true });
      p = await book(dir, way);
      const copy = await book(other, way);
      await p.ask("save", { text: "left" });
      await copy.ask("save", { text: "right" });
      const held = await button(p);
      seen[way] = `${await copy.ask("undo", { edit: held.edit })}: ${await texts(copy)}`;
      await p.kill();
      await copy.kill();
    }
    expect(seen).toEqual({ place: "undone: a", origin: "changed: a,right" });

    // The limit of `origin`: the same change at the same place in both copies has one name. Taking it back is taking back an equal edit.
    const dir = folder();
    let p = await book(dir, "origin");
    await p.ask("save", { text: "a" });
    await p.kill();
    const other = folder();
    cpSync(dir, other, { recursive: true });
    p = await book(dir, "origin");
    const copy = await book(other, "origin");
    await p.ask("save", { text: "same" });
    await copy.ask("save", { text: "same" });
    expect((await button(p)).edit).toBe((await button(copy)).edit);
    await p.kill();
    await copy.kill();
  });
});

describe("two callers", () => {
  it.each(ways)(
    "%s: both hold one button and click. One hears `undone`, the other `changed`, and one edit is taken back",
    async (way) => {
      const p = await book(folder(), way);
      await p.ask("save", { text: "a" });
      await p.ask("save", { text: "b" });
      const held = await button(p);
      const answers = await Promise.all([
        p.ask("undo", { edit: held.edit }, "one"),
        p.ask("undo", { edit: held.edit }, "two"),
      ]);
      expect(answers.toSorted()).toEqual(["changed", "undone"]);
      expect(await texts(p)).toBe("a");
      await p.kill();
    },
  );

  it.each(ways)(
    "%s: two copies of one process, each sent the same click with the same message id. One reversal, one answer",
    async (way) => {
      const dir = folder();
      const first = await book(dir, way);
      await first.ask("save", { text: "a" });
      await first.ask("save", { text: "b" });
      const held = await button(first);
      expect(await first.ask("undo", { edit: held.edit }, "click")).toBe("undone");
      await first.kill();
      const second = await book(dir, way);
      expect(await second.ask("undo", { edit: held.edit }, "click")).toBe("undone");
      expect(await texts(second)).toBe("a");
      await second.kill();
    },
  );
});

describe("undo, then redo", () => {
  it.each(ways)(
    "%s: the edit keeps its name. The redo button holds the name the undo button held, and an undo button from before works again after the redo",
    async (way) => {
      const p = await book(folder(), way);
      await p.ask("save", { text: "a" });
      const undo = await button(p);
      expect(await p.ask("undo", { edit: undo.edit })).toBe("undone");
      const redo = await button(p, "nextRedo");
      expect(redo.edit).toBe(undo.edit);
      // The undo button is stale while the edit is undone.
      expect(await p.ask("undo", { edit: undo.edit })).toBe("changed");
      expect(await p.ask("redo", { edit: redo.edit })).toBe("redone");
      expect(await texts(p)).toBe("a");
      expect((await button(p)).edit).toBe(undo.edit);
      expect(await p.ask("undo", { edit: undo.edit })).toBe("undone");
      expect(await texts(p)).toBe("");
      // A redo button for an edit that a new save has given up.
      await p.ask("save", { text: "b" });
      expect(await p.ask("redo", { edit: redo.edit })).toBe("changed");
      expect(await texts(p)).toBe("b");
      await p.kill();
    },
  );

  it.each(ways)(
    "%s: a wrong kind of button. An undo name sent to redo, and a name that was never given, are both `changed`",
    async (way) => {
      const p = await book(folder(), way);
      await p.ask("save", { text: "a" });
      const undo = await button(p);
      expect(await p.ask("redo", { edit: undo.edit })).toBe("changed");
      expect(await p.ask("undo", { edit: "nothing" })).toBe("changed");
      expect(await p.ask("undo", { edit: "" })).toBe("changed");
      expect(await texts(p)).toBe("a");
      await p.kill();
    },
  );
});
