/**
 * The checks of the outline, from `SPEC.md` and the withheld change alone. They reach an implementation only
 * through the port. Each check makes its own empty folder and closes what it opens.
 *
 * The checks are kept as lists (`startCases`, `changeCases`) so that the controls can run one body against a wrong
 * implementation and see it fail. `startChecks` and `changeChecks` declare them as vitest tests.
 */
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

import { describe, expect, it } from "vitest";

import type { App, Open, Reply } from "../../port.ts";

export interface StartCase {
  readonly name: string;
  readonly run: (open: Open) => Promise<void>;
}
export interface ChangeCase {
  readonly name: string;
  readonly run: (before: Open, after: Open) => Promise<void>;
}

// ---------------------------------------------------------------------------------------------------- helpers

let counter = 0;
/** A fresh message id. */
const mid = (): string => `msg-${++counter}`;

const folder = (): string => fs.mkdtempSync(path.join(os.tmpdir(), "study-"));

/** One world: an empty folder, opened once, closed and deleted at the end. */
const world = async (open: Open, body: (app: App) => Promise<void>): Promise<void> => {
  const dir = folder();
  const app = await open(dir);
  try {
    await body(app);
  } finally {
    await app.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
};

/** One folder across the change: opened with `before`, closed, then THE SAME folder opened with `after`. */
const across = async (
  before: Open,
  after: Open,
  first: (app: App) => Promise<void>,
  then: (app: App) => Promise<void>,
): Promise<void> => {
  const dir = folder();
  try {
    const old = await before(dir);
    try {
      await first(old);
    } finally {
      await old.close();
    }
    const app = await after(dir);
    try {
      await then(app);
    } finally {
      await app.close();
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
};

/** The reply is `ok` and holds at least these fields. Extra fields are allowed. */
const isOk = (reply: Reply, value: unknown): void => {
  expect(reply).toMatchObject({ ok: value });
};
/** The reply is the declared failure `tag`, with at least these fields in `data`. */
const isFailed = (reply: Reply, tag: string, data?: Record<string, unknown>): void => {
  expect(reply).toMatchObject(data === undefined ? { failed: { tag } } : { failed: { tag, data } });
};

const add = (
  app: App,
  text: string,
  under: number | null = null,
  id: string = mid(),
): Promise<Reply> => app.send(id, "add", { text, under });
const move = (
  app: App,
  item: number,
  under: number | null,
  at: number,
  id: string = mid(),
): Promise<Reply> => app.send(id, "move", { id: item, under, at });
const indent = (app: App, item: number, id: string = mid()): Promise<Reply> =>
  app.send(id, "indent", { id: item });
const remove = (app: App, item: number, id: string = mid()): Promise<Reply> =>
  app.send(id, "remove", { id: item });
const restore = (app: App, item: number, id: string = mid()): Promise<Reply> =>
  app.send(id, "restore", { id: item });

/** Adds texts in order and expects ids to count up from `from`. Each entry is `[text, under]`. */
const build = async (
  app: App,
  rows: ReadonlyArray<readonly [string, number | null]>,
  from = 1,
): Promise<void> => {
  let id = from;
  for (const [text, under] of rows) {
    const reply = await add(app, text, under);
    isOk(reply, { id, text, under });
    id += 1;
  }
};

const okOf = async (asked: Promise<Reply>): Promise<unknown> => {
  const reply = await asked;
  expect(reply).toHaveProperty("ok");
  return (reply as { ok: unknown }).ok;
};
/** The ids of a parent's children, in order. */
const kids = async (app: App, under: number | null): Promise<number[]> =>
  ((await okOf(app.read("children", { under }))) as Array<{ id: number }>).map((child) => child.id);
/** The outline as `id:depth` words, in reading order. */
const shape = async (app: App): Promise<string[]> =>
  ((await okOf(app.read("outline"))) as Array<{ id: number; depth: number }>).map(
    (row) => `${row.id}:${row.depth}`,
  );
const tags = async (app: App): Promise<string[]> => (await app.events()).map((event) => event.tag);

/** Everything the questions and the announcements show, for ids 1 to `upTo`. Used to see that nothing changed. */
const picture = async (app: App, upTo: number): Promise<unknown> => {
  const items: unknown[] = [];
  for (let id = 1; id <= upTo; id += 1) {
    items.push([
      await app.read("item", { id }),
      await app.read("children", { under: id }),
      await app.read("path", { id }),
    ]);
  }
  return {
    items,
    top: await app.read("children", { under: null }),
    outline: await app.read("outline"),
    events: await app.events(),
  };
};

/**
 * A small tree used by many checks:
 *   1 a
 *     4 a1
 *       6 a1x
 *     5 a2
 *   2 b
 *   3 c
 */
const tree = (app: App): Promise<void> =>
  build(app, [
    ["a", null],
    ["b", null],
    ["c", null],
    ["a1", 1],
    ["a2", 1],
    ["a1x", 4],
  ]);
const treeShape = ["1:0", "4:1", "6:2", "5:1", "2:0", "3:0"];

/** The positions of every parent's children are 0, 1, 2, ... as `item` reports them. */
const noGaps = async (app: App, upTo: number): Promise<void> => {
  for (const under of [null, ...Array.from({ length: upTo }, (_, i) => i + 1)]) {
    const ids = await kids(app, under);
    for (const [at, id] of ids.entries()) isOk(await app.read("item", { id }), { id, under, at });
  }
};

// ------------------------------------------------------------------------------------------ the starting checks

export const startCases: ReadonlyArray<StartCase> = [
  {
    name: "add: ids count up from 1, the item goes last, the text is kept as given",
    run: (open) =>
      world(open, async (app) => {
        isOk(await add(app, "first"), { id: 1, text: "first", under: null, at: 0 });
        isOk(await add(app, "  two  words "), { id: 2, text: "  two  words ", under: null, at: 1 });
        isOk(await add(app, "child", 1), { id: 3, text: "child", under: 1, at: 0 });
        isOk(await add(app, "child", 1), { id: 4, text: "child", under: 1, at: 1 });
        isOk(await app.read("item", { id: 2 }), {
          id: 2,
          text: "  two  words ",
          under: null,
          at: 1,
        });
        expect(await kids(app, null)).toEqual([1, 2]);
        expect(await kids(app, 1)).toEqual([3, 4]);
      }),
  },
  {
    name: "move: the example of the spec (1, 2, 3 becomes 2, 3, 1, and at 3 is NoPlace)",
    run: (open) =>
      world(open, async (app) => {
        await build(app, [
          ["one", null],
          ["two", null],
          ["three", null],
        ]);
        isFailed(await move(app, 1, null, 3), "NoPlace", { at: 3, most: 2 });
        expect(await kids(app, null)).toEqual([1, 2, 3]);
        isOk(await move(app, 1, null, 2), { id: 1, under: null, at: 2 });
        expect(await kids(app, null)).toEqual([2, 3, 1]);
        await noGaps(app, 3);
      }),
  },
  {
    name: "move: to another parent, with everything below it, and nothing else changes its parent",
    run: (open) =>
      world(open, async (app) => {
        await tree(app);
        isOk(await move(app, 4, 2, 0), { id: 4, under: 2, at: 0 });
        isOk(await app.read("item", { id: 4 }), { id: 4, text: "a1", under: 2, at: 0 });
        expect(await kids(app, 4)).toEqual([6]);
        isOk(await app.read("item", { id: 6 }), { id: 6, text: "a1x", under: 4, at: 0 });
        isOk(await app.read("item", { id: 5 }), { id: 5, text: "a2", under: 1, at: 0 });
        isOk(await app.read("item", { id: 1 }), { id: 1, under: null, at: 0 });
        isOk(await app.read("item", { id: 2 }), { id: 2, under: null, at: 1 });
        isOk(await app.read("item", { id: 3 }), { id: 3, under: null, at: 2 });
        expect(await shape(app)).toEqual(["1:0", "5:1", "2:0", "4:1", "6:2", "3:0"]);
        isOk(await app.read("path", { id: 6 }), [2, 4, 6]);
        await noGaps(app, 6);
      }),
  },
  {
    name: "move: to the top level and into the middle of a row",
    run: (open) =>
      world(open, async (app) => {
        await tree(app);
        isOk(await move(app, 4, null, 1), { id: 4, under: null, at: 1 });
        expect(await kids(app, null)).toEqual([1, 4, 2, 3]);
        isOk(await move(app, 3, null, 0), { id: 3, under: null, at: 0 });
        expect(await kids(app, null)).toEqual([3, 1, 4, 2]);
        isOk(await move(app, 2, 1, 1), { id: 2, under: 1, at: 1 });
        expect(await kids(app, 1)).toEqual([5, 2]);
        expect(await shape(app)).toEqual(["3:0", "1:0", "5:1", "2:1", "4:0", "6:1"]);
        await noGaps(app, 6);
      }),
  },
  {
    name: "move: to the place the item already has is ok, changes nothing and announces nothing",
    run: (open) =>
      world(open, async (app) => {
        await tree(app);
        const before = await picture(app, 6);
        isOk(await move(app, 2, null, 1), { id: 2, under: null, at: 1 });
        isOk(await move(app, 5, 1, 1), { id: 5, under: 1, at: 1 });
        expect(await picture(app, 6)).toEqual(before);
      }),
  },
  {
    name: "indent: the item becomes the last child of the sibling just above it, with its own children",
    run: (open) =>
      world(open, async (app) => {
        await tree(app);
        isOk(await indent(app, 2), { id: 2, under: 1, at: 2 });
        expect(await kids(app, 1)).toEqual([4, 5, 2]);
        isOk(await indent(app, 5), { id: 5, under: 4, at: 1 });
        expect(await kids(app, 4)).toEqual([6, 5]);
        isOk(await indent(app, 3), { id: 3, under: 1, at: 2 });
        isOk(await app.read("item", { id: 3 }), { id: 3, text: "c", under: 1, at: 2 });
        expect(await shape(app)).toEqual(["1:0", "4:1", "6:2", "5:2", "2:1", "3:1"]);
        isOk(await move(app, 4, null, 1), { id: 4, under: null, at: 1 });
        isOk(await indent(app, 4), { id: 4, under: 1, at: 2 });
        expect(await kids(app, 4)).toEqual([6, 5]);
        isOk(await app.read("item", { id: 4 }), { id: 4, text: "a1" });
        await noGaps(app, 6);
      }),
  },
  {
    name: "remove: the item and everything below it go, and `removed` holds their ids, rising",
    run: (open) =>
      world(open, async (app) => {
        await tree(app);
        await add(app, "a0x", 4);
        isOk(await move(app, 7, 4, 0), { id: 7, under: 4, at: 0 });
        const reply = await remove(app, 4);
        expect(reply).toEqual({ ok: { removed: [4, 6, 7] } });
        for (const id of [4, 6, 7]) {
          expect(await app.read("item", { id })).toEqual({ ok: null });
          expect(await app.read("path", { id })).toEqual({ ok: null });
          expect(await app.read("children", { under: id })).toEqual({ ok: [] });
        }
        expect(await shape(app)).toEqual(["1:0", "5:1", "2:0", "3:0"]);
        isOk(await app.read("item", { id: 5 }), { id: 5, under: 1, at: 0 });
        expect(await remove(app, 1)).toEqual({ ok: { removed: [1, 5] } });
        expect(await kids(app, null)).toEqual([2, 3]);
        await noGaps(app, 7);
      }),
  },
  {
    name: "remove: the children left behind close the gap",
    run: (open) =>
      world(open, async (app) => {
        await build(app, [
          ["one", null],
          ["two", null],
          ["three", null],
        ]);
        expect(await remove(app, 2)).toEqual({ ok: { removed: [2] } });
        isOk(await app.read("item", { id: 3 }), { id: 3, under: null, at: 1 });
        isOk(await add(app, "four"), { id: 4, under: null, at: 2 });
      }),
  },
  {
    name: "ids are never used twice after a remove",
    run: (open) =>
      world(open, async (app) => {
        await build(app, [
          ["one", null],
          ["two", null],
        ]);
        await remove(app, 2);
        isOk(await add(app, "three"), { id: 3, under: null, at: 1 });
        await remove(app, 3);
        await remove(app, 1);
        isOk(await add(app, "four"), { id: 4, under: null, at: 0 });
      }),
  },
  {
    name: "item: gives id, text, under and at, or null when no such item",
    run: (open) =>
      world(open, async (app) => {
        await tree(app);
        isOk(await app.read("item", { id: 1 }), { id: 1, text: "a", under: null, at: 0 });
        isOk(await app.read("item", { id: 3 }), { id: 3, text: "c", under: null, at: 2 });
        isOk(await app.read("item", { id: 5 }), { id: 5, text: "a2", under: 1, at: 1 });
        isOk(await app.read("item", { id: 6 }), { id: 6, text: "a1x", under: 4, at: 0 });
        expect(await app.read("item", { id: 7 })).toEqual({ ok: null });
        expect(await app.read("item", { id: 0 })).toEqual({ ok: null });
      }),
  },
  {
    name: "children: a parent's children in order, [] when it has none or names no item",
    run: (open) =>
      world(open, async (app) => {
        expect(await app.read("children", { under: null })).toEqual({ ok: [] });
        await tree(app);
        isOk(await app.read("children", { under: null }), [
          { id: 1, text: "a" },
          { id: 2, text: "b" },
          { id: 3, text: "c" },
        ]);
        isOk(await app.read("children", { under: 1 }), [
          { id: 4, text: "a1" },
          { id: 5, text: "a2" },
        ]);
        isOk(await app.read("children", { under: 4 }), [{ id: 6, text: "a1x" }]);
        expect(await app.read("children", { under: 6 })).toEqual({ ok: [] });
        expect(await app.read("children", { under: 99 })).toEqual({ ok: [] });
      }),
  },
  {
    name: "path: the ids from the top level down to the item, or null when no such item",
    run: (open) =>
      world(open, async (app) => {
        await tree(app);
        expect(await app.read("path", { id: 2 })).toEqual({ ok: [2] });
        expect(await app.read("path", { id: 5 })).toEqual({ ok: [1, 5] });
        expect(await app.read("path", { id: 6 })).toEqual({ ok: [1, 4, 6] });
        expect(await app.read("path", { id: 99 })).toEqual({ ok: null });
      }),
  },
  {
    name: "outline: every item in reading order with its depth, [] when empty",
    run: (open) =>
      world(open, async (app) => {
        expect(await app.read("outline")).toEqual({ ok: [] });
        await tree(app);
        isOk(await app.read("outline"), [
          { id: 1, text: "a", depth: 0 },
          { id: 4, text: "a1", depth: 1 },
          { id: 6, text: "a1x", depth: 2 },
          { id: 5, text: "a2", depth: 1 },
          { id: 2, text: "b", depth: 0 },
          { id: 3, text: "c", depth: 0 },
        ]);
      }),
  },
  {
    name: "questions change nothing",
    run: (open) =>
      world(open, async (app) => {
        await tree(app);
        const before = await picture(app, 7);
        expect(await picture(app, 7)).toEqual(before);
        isOk(await add(app, "next"), { id: 7 });
      }),
  },
  {
    name: "announcements: added, moved and removed, once each, in order of happening",
    run: (open) =>
      world(open, async (app) => {
        expect(await app.events()).toEqual([]);
        await tree(app);
        await move(app, 4, 2, 0);
        await indent(app, 3);
        await remove(app, 4);
        expect(await app.events()).toMatchObject([
          { tag: "added", data: { id: 1, under: null, at: 0 } },
          { tag: "added", data: { id: 2, under: null, at: 1 } },
          { tag: "added", data: { id: 3, under: null, at: 2 } },
          { tag: "added", data: { id: 4, under: 1, at: 0 } },
          { tag: "added", data: { id: 5, under: 1, at: 1 } },
          { tag: "added", data: { id: 6, under: 4, at: 0 } },
          { tag: "moved", data: { id: 4, under: 2, at: 0 } },
          { tag: "moved", data: { id: 3, under: 2, at: 1 } },
          { tag: "removed", data: { ids: [4, 6] } },
        ]);
      }),
  },
  {
    name: "add fails: Empty for an empty text or only spaces, NoItem for a missing parent, Empty first",
    run: (open) =>
      world(open, async (app) => {
        await add(app, "one");
        isFailed(await add(app, ""), "Empty");
        isFailed(await add(app, "   "), "Empty");
        isFailed(await add(app, "x", 9), "NoItem", { id: 9 });
        isFailed(await add(app, " ", 9), "Empty");
      }),
  },
  {
    name: "move fails: NoItem for the id, or else for the parent, with the id that is missing",
    run: (open) =>
      world(open, async (app) => {
        await add(app, "one");
        isFailed(await move(app, 7, null, 0), "NoItem", { id: 7 });
        isFailed(await move(app, 1, 8, 0), "NoItem", { id: 8 });
        isFailed(await move(app, 7, 8, 0), "NoItem", { id: 7 });
        isFailed(await move(app, 7, null, 50), "NoItem", { id: 7 });
        isFailed(await move(app, 1, 8, 50), "NoItem", { id: 8 });
      }),
  },
  {
    name: "move fails: Cycle when the parent is the item itself or an item below it, before NoPlace",
    run: (open) =>
      world(open, async (app) => {
        await tree(app);
        isFailed(await move(app, 1, 1, 0), "Cycle", { id: 1, under: 1 });
        isFailed(await move(app, 1, 4, 0), "Cycle", { id: 1, under: 4 });
        isFailed(await move(app, 1, 6, 0), "Cycle", { id: 1, under: 6 });
        isFailed(await move(app, 1, 6, 50), "Cycle", { id: 1, under: 6 });
        isFailed(await move(app, 2, 2, 0), "Cycle", { id: 2, under: 2 });
      }),
  },
  {
    name: "move fails: NoPlace when `at` is not a whole number from 0 to `most`",
    run: (open) =>
      world(open, async (app) => {
        await tree(app);
        isFailed(await move(app, 2, null, 3), "NoPlace", { at: 3, most: 2 });
        isFailed(await move(app, 2, null, -1), "NoPlace", { at: -1, most: 2 });
        isFailed(await move(app, 2, null, 1.5), "NoPlace", { at: 1.5, most: 2 });
        isFailed(await move(app, 2, 1, 3), "NoPlace", { at: 3, most: 2 });
        isFailed(await move(app, 5, 1, 2), "NoPlace", { at: 2, most: 1 });
        isFailed(await move(app, 2, 6, 1), "NoPlace", { at: 1, most: 0 });
        isOk(await move(app, 2, 1, 2), { id: 2, under: 1, at: 2 });
      }),
  },
  {
    name: "indent fails: NoItem, and NoSiblingAbove for the first child of its parent",
    run: (open) =>
      world(open, async (app) => {
        await tree(app);
        isFailed(await indent(app, 9), "NoItem", { id: 9 });
        isFailed(await indent(app, 1), "NoSiblingAbove", { id: 1 });
        isFailed(await indent(app, 4), "NoSiblingAbove", { id: 4 });
        isFailed(await indent(app, 6), "NoSiblingAbove", { id: 6 });
      }),
  },
  {
    name: "remove fails: NoItem, also for an item that was already removed",
    run: (open) =>
      world(open, async (app) => {
        await tree(app);
        isFailed(await remove(app, 9), "NoItem", { id: 9 });
        await remove(app, 4);
        isFailed(await remove(app, 4), "NoItem", { id: 4 });
        isFailed(await remove(app, 6), "NoItem", { id: 6 });
      }),
  },
  {
    name: "a failed input changes nothing and announces nothing",
    run: (open) =>
      world(open, async (app) => {
        await tree(app);
        const before = await picture(app, 8);
        isFailed(await add(app, ""), "Empty");
        isFailed(await add(app, "  "), "Empty");
        isFailed(await add(app, "x", 9), "NoItem");
        isFailed(await move(app, 9, null, 0), "NoItem");
        isFailed(await move(app, 2, 9, 0), "NoItem");
        isFailed(await move(app, 1, 6, 0), "Cycle");
        isFailed(await move(app, 2, 1, 7), "NoPlace");
        isFailed(await indent(app, 9), "NoItem");
        isFailed(await indent(app, 4), "NoSiblingAbove");
        isFailed(await remove(app, 9), "NoItem");
        expect(await picture(app, 8)).toEqual(before);
        isOk(await add(app, "next"), { id: 7, under: null, at: 3 });
      }),
  },
  {
    name: "a failed input changes nothing, also after reopen",
    run: (open) =>
      world(open, async (app) => {
        await tree(app);
        const before = await picture(app, 8);
        isFailed(await add(app, " "), "Empty");
        isFailed(await move(app, 1, 4, 0), "Cycle");
        isFailed(await move(app, 3, null, 9), "NoPlace");
        isFailed(await indent(app, 1), "NoSiblingAbove");
        isFailed(await remove(app, 9), "NoItem");
        await app.reopen();
        expect(await picture(app, 8)).toEqual(before);
        isOk(await add(app, "next"), { id: 7, under: null, at: 3 });
      }),
  },
  {
    name: "replay: an add sent again gives the first reply and adds nothing",
    run: (open) =>
      world(open, async (app) => {
        const first = await add(app, "one", null, "same");
        isOk(first, { id: 1 });
        const before = await picture(app, 3);
        expect(await add(app, "one", null, "same")).toEqual(first);
        expect(await add(app, "one", null, "same")).toEqual(first);
        expect(await picture(app, 3)).toEqual(before);
        isOk(await add(app, "two"), { id: 2, under: null, at: 1 });
      }),
  },
  {
    name: "replay: an add sent again after its item was removed still gives the first id and adds nothing",
    run: (open) =>
      world(open, async (app) => {
        await add(app, "keep");
        const first = await add(app, "gone", null, "same");
        isOk(first, { id: 2 });
        await remove(app, 2);
        const before = await picture(app, 4);
        expect(await add(app, "gone", null, "same")).toEqual(first);
        expect(await picture(app, 4)).toEqual(before);
        await app.reopen();
        expect(await add(app, "gone", null, "same")).toEqual(first);
        expect(await picture(app, 4)).toEqual(before);
        isOk(await add(app, "new"), { id: 3 });
      }),
  },
  {
    name: "replay: move, indent and remove sent again give the first reply when the world has moved on",
    run: (open) =>
      world(open, async (app) => {
        await tree(app);
        const moved = await move(app, 1, null, 2, "the-move");
        isOk(moved, { id: 1, under: null, at: 2 });
        await move(app, 1, null, 0);
        const indented = await indent(app, 3, "the-indent");
        isOk(indented, { id: 3, under: 2, at: 0 });
        await move(app, 3, null, 0);
        const removed = await remove(app, 5, "the-remove");
        expect(removed).toEqual({ ok: { removed: [5] } });
        const before = await picture(app, 7);
        expect(await move(app, 1, null, 2, "the-move")).toEqual(moved);
        expect(await indent(app, 3, "the-indent")).toEqual(indented);
        expect(await remove(app, 5, "the-remove")).toEqual(removed);
        expect(await picture(app, 7)).toEqual(before);
      }),
  },
  {
    name: "replay: a failed input sent again gives the same failure, also when it would work now",
    run: (open) =>
      world(open, async (app) => {
        await add(app, "one");
        const noParent = await add(app, "child", 2, "early");
        isFailed(noParent, "NoItem", { id: 2 });
        const noSibling = await indent(app, 1, "alone");
        isFailed(noSibling, "NoSiblingAbove", { id: 1 });
        await add(app, "two");
        await move(app, 1, null, 1);
        const before = await picture(app, 4);
        expect(await add(app, "child", 2, "early")).toEqual(noParent);
        expect(await indent(app, 1, "alone")).toEqual(noSibling);
        await app.reopen();
        expect(await add(app, "child", 2, "early")).toEqual(noParent);
        expect(await indent(app, 1, "alone")).toEqual(noSibling);
        expect(await picture(app, 4)).toEqual(before);
      }),
  },
  {
    name: "replay after reopen: every input sent again gives its first reply and nothing new",
    run: (open) =>
      world(open, async (app) => {
        await tree(app);
        const added = await add(app, "d", 2, "r-add");
        const moved = await move(app, 7, 1, 0, "r-move");
        const indented = await indent(app, 3, "r-indent");
        const removed = await remove(app, 4, "r-remove");
        const refused = await move(app, 1, 5, 0, "r-cycle");
        isFailed(refused, "Cycle", { id: 1, under: 5 });
        const before = await picture(app, 9);
        await app.reopen();
        expect(await add(app, "d", 2, "r-add")).toEqual(added);
        expect(await move(app, 7, 1, 0, "r-move")).toEqual(moved);
        expect(await indent(app, 3, "r-indent")).toEqual(indented);
        expect(await remove(app, 4, "r-remove")).toEqual(removed);
        expect(await move(app, 1, 5, 0, "r-cycle")).toEqual(refused);
        expect(await picture(app, 9)).toEqual(before);
        isOk(await add(app, "next"), { id: 8 });
      }),
  },
  {
    name: "reopen: items, places, order and the announcements survive",
    run: (open) =>
      world(open, async (app) => {
        await tree(app);
        await move(app, 4, 2, 0);
        await indent(app, 3);
        await move(app, 1, null, 1);
        await remove(app, 5);
        const before = await picture(app, 8);
        expect(((before as { events: unknown[] }).events as unknown[]).length).toBe(10);
        await app.reopen();
        expect(await picture(app, 8)).toEqual(before);
        await app.reopen();
        await app.reopen();
        expect(await picture(app, 8)).toEqual(before);
        expect(await shape(app)).toEqual(["2:0", "4:1", "6:2", "3:1", "1:0"]);
      }),
  },
  {
    name: "reopen: the next id survives, also after a remove of the newest item",
    run: (open) =>
      world(open, async (app) => {
        await build(app, [
          ["one", null],
          ["two", null],
          ["three", null],
        ]);
        await remove(app, 3);
        await remove(app, 2);
        await app.reopen();
        isOk(await add(app, "four"), { id: 4, under: null, at: 1 });
        await app.reopen();
        isOk(await add(app, "five", 4), { id: 5, under: 4, at: 0 });
      }),
  },
  {
    name: "reopen: work goes on after it and is announced after the old announcements",
    run: (open) =>
      world(open, async (app) => {
        await tree(app);
        await app.reopen();
        isOk(await move(app, 4, null, 0), { id: 4, under: null, at: 0 });
        isOk(await indent(app, 2), { id: 2, under: 1, at: 1 });
        expect(await remove(app, 1)).toEqual({ ok: { removed: [1, 2, 5] } });
        await app.reopen();
        expect(await shape(app)).toEqual(["4:0", "6:1", "3:0"]);
        expect(await tags(app)).toEqual([
          "added",
          "added",
          "added",
          "added",
          "added",
          "added",
          "moved",
          "moved",
          "removed",
        ]);
        await noGaps(app, 6);
      }),
  },
  {
    name: "the loop race, a under b first: the first gets ok and the other Cycle",
    run: (open) =>
      world(open, async (app) => {
        await build(app, [
          ["a", null],
          ["b", null],
        ]);
        isOk(await move(app, 1, 2, 0), { id: 1, under: 2, at: 0 });
        isFailed(await move(app, 2, 1, 0), "Cycle", { id: 2, under: 1 });
        expect(await shape(app)).toEqual(["2:0", "1:1"]);
        expect(await tags(app)).toEqual(["added", "added", "moved"]);
      }),
  },
  {
    name: "the loop race, b under a first: the first gets ok and the other Cycle",
    run: (open) =>
      world(open, async (app) => {
        await build(app, [
          ["a", null],
          ["b", null],
        ]);
        isOk(await move(app, 2, 1, 0), { id: 2, under: 1, at: 0 });
        isFailed(await move(app, 1, 2, 0), "Cycle", { id: 1, under: 2 });
        expect(await shape(app)).toEqual(["1:0", "2:1"]);
        expect(await tags(app)).toEqual(["added", "added", "moved"]);
      }),
  },
  {
    name: "the loop race at the same moment: one ok, one Cycle, no loop, also after reopen",
    run: (open) =>
      world(open, async (app) => {
        await build(app, [
          ["a", null],
          ["b", null],
        ]);
        const [ab, ba] = await Promise.all([move(app, 1, 2, 0), move(app, 2, 1, 0)]);
        const won = "ok" in ab ? ab : ba;
        const lost = "ok" in ab ? ba : ab;
        const expected = "ok" in ab ? ["2:0", "1:1"] : ["1:0", "2:1"];
        if ("ok" in ab) {
          isOk(won, { id: 1, under: 2, at: 0 });
          isFailed(lost, "Cycle", { id: 2, under: 1 });
        } else {
          isOk(won, { id: 2, under: 1, at: 0 });
          isFailed(lost, "Cycle", { id: 1, under: 2 });
        }
        expect(await shape(app)).toEqual(expected);
        expect(await tags(app)).toEqual(["added", "added", "moved"]);
        await app.reopen();
        expect(await shape(app)).toEqual(expected);
        expect(await tags(app)).toEqual(["added", "added", "moved"]);
      }),
  },
  {
    name: "two adds at the same moment get two ids and two places",
    run: (open) =>
      world(open, async (app) => {
        const [one, two] = await Promise.all([add(app, "one"), add(app, "two")]);
        const ids = [one, two]
          .map((reply) => (reply as { ok: { id: number; at: number } }).ok.id)
          .sort();
        const ats = [one, two]
          .map((reply) => (reply as { ok: { id: number; at: number } }).ok.at)
          .sort();
        expect(ids).toEqual([1, 2]);
        expect(ats).toEqual([0, 1]);
        expect((await kids(app, null)).sort()).toEqual([1, 2]);
        expect(await tags(app)).toEqual(["added", "added"]);
        await noGaps(app, 2);
      }),
  },
  {
    name: "one message id sent twice at the same moment gives one reply and one item",
    run: (open) =>
      world(open, async (app) => {
        const [one, two] = await Promise.all([
          add(app, "one", null, "twin"),
          add(app, "one", null, "twin"),
        ]);
        isOk(one, { id: 1, text: "one", under: null, at: 0 });
        expect(two).toEqual(one);
        expect(await kids(app, null)).toEqual([1]);
        expect(await tags(app)).toEqual(["added"]);
        isOk(await add(app, "two"), { id: 2 });
      }),
  },
  {
    name: "two removes of one item at the same moment: one removes it, the other gets NoItem",
    run: (open) =>
      world(open, async (app) => {
        await tree(app);
        const replies = await Promise.all([remove(app, 4), remove(app, 4)]);
        const done = replies.filter((reply) => "ok" in reply);
        const refused = replies.filter((reply) => "failed" in reply);
        expect(done).toEqual([{ ok: { removed: [4, 6] } }]);
        expect(refused.length).toBe(1);
        isFailed(refused[0] as Reply, "NoItem", { id: 4 });
        expect((await tags(app)).filter((tag) => tag === "removed")).toEqual(["removed"]);
      }),
  },
];

// ------------------------------------------------------------------------------------- the checks of the change

/** History made on the first version: the small tree, one move, one indent. Shape: 1(5) 2(4(6) 3). */
const history = async (app: App): Promise<void> => {
  await tree(app);
  await move(app, 4, 2, 0);
  await indent(app, 3);
};
const historyShape = ["1:0", "5:1", "2:0", "4:1", "6:2", "3:1"];

export const changeCases: ReadonlyArray<ChangeCase> = [
  {
    name: "what was saved before the change is still there after it, and after reopen",
    run: async (before, after) => {
      let saved: unknown;
      await across(
        before,
        after,
        async (app) => {
          await history(app);
          await remove(app, 5);
          saved = await picture(app, 8);
        },
        async (app) => {
          expect(await picture(app, 8)).toEqual(saved);
          await app.reopen();
          expect(await picture(app, 8)).toEqual(saved);
          isOk(await add(app, "next"), { id: 7, under: null, at: 2 });
        },
      );
    },
  },
  {
    name: "the same message id gives its first reply across the change, and after reopen",
    run: async (before, after) => {
      const first: Record<string, Reply> = {};
      let saved: unknown;
      const all = async (app: App): Promise<Record<string, Reply>> => ({
        add: await add(app, "d", 2, "x-add"),
        move: await move(app, 7, 1, 0, "x-move"),
        indent: await indent(app, 5, "x-indent"),
        remove: await remove(app, 6, "x-remove"),
        empty: await add(app, " ", null, "x-empty"),
        cycle: await move(app, 2, 4, 0, "x-cycle"),
        place: await move(app, 1, null, 9, "x-place"),
        none: await remove(app, 42, "x-none"),
      });
      await across(
        before,
        after,
        async (app) => {
          await history(app);
          Object.assign(first, await all(app));
          isOk(first.add as Reply, { id: 7 });
          isFailed(first.cycle as Reply, "Cycle");
          await move(app, 7, null, 0);
          saved = await picture(app, 9);
        },
        async (app) => {
          expect(await all(app)).toEqual(first);
          expect(await picture(app, 9)).toEqual(saved);
          await app.reopen();
          expect(await all(app)).toEqual(first);
          expect(await picture(app, 9)).toEqual(saved);
          isOk(await add(app, "next"), { id: 8 });
        },
      );
    },
  },
  {
    name: "the old inputs and questions work as before on a folder from before the change",
    run: (before, after) =>
      across(before, after, history, async (app) => {
        isOk(await add(app, "new", 4), { id: 7, text: "new", under: 4, at: 1 });
        isOk(await move(app, 4, null, 0), { id: 4, under: null, at: 0 });
        isOk(await indent(app, 2), { id: 2, under: 1, at: 1 });
        isFailed(await move(app, 4, 6, 0), "Cycle", { id: 4, under: 6 });
        isFailed(await move(app, 4, null, 3), "NoPlace", { at: 3, most: 1 });
        isFailed(await indent(app, 4), "NoSiblingAbove", { id: 4 });
        expect(await remove(app, 1)).toEqual({ ok: { removed: [1, 2, 3, 5] } });
        expect(await shape(app)).toEqual(["4:0", "6:1", "7:1"]);
        isOk(await app.read("path", { id: 7 }), [4, 7]);
        expect(await tags(app)).toEqual([
          ...["added", "added", "added", "added", "added", "added", "moved", "moved"],
          ...["added", "moved", "moved", "removed"],
        ]);
        await noGaps(app, 7);
      }),
  },
  {
    name: "restore: the branch comes back with the same ids, texts and order, at the place it had",
    run: (before, after) =>
      across(before, after, history, async (app) => {
        await add(app, "a1y", 4);
        const whole = await picture(app, 9);
        expect(await remove(app, 4)).toEqual({ ok: { removed: [4, 6, 7] } });
        expect(await shape(app)).toEqual(["1:0", "5:1", "2:0", "3:1"]);
        isOk(await restore(app, 4), { id: 4, under: 2, at: 0 });
        expect(await shape(app)).toEqual(["1:0", "5:1", "2:0", "4:1", "6:2", "7:2", "3:1"]);
        const now = (await picture(app, 9)) as { items: unknown; top: unknown; outline: unknown };
        const then = whole as { items: unknown; top: unknown; outline: unknown };
        expect(now.items).toEqual(then.items);
        expect(now.top).toEqual(then.top);
        expect(now.outline).toEqual(then.outline);
        isOk(await app.read("item", { id: 6 }), { id: 6, text: "a1x", under: 4, at: 0 });
        isOk(await app.read("path", { id: 7 }), [2, 4, 7]);
        await noGaps(app, 7);
      }),
  },
  {
    name: "restore: a top-level branch goes back to the top level at its position",
    run: (before, after) =>
      across(before, after, history, async (app) => {
        expect(await remove(app, 1)).toEqual({ ok: { removed: [1, 5] } });
        isOk(await restore(app, 1), { id: 1, under: null, at: 0 });
        expect(await shape(app)).toEqual(historyShape);
      }),
  },
  {
    name: "restore: it goes last when the old parent now has fewer children than the old position",
    run: (before, after) =>
      across(before, after, history, async (app) => {
        await build(
          app,
          [
            ["p", null],
            ["p0", 7],
            ["p1", 7],
            ["p2", 7],
          ],
          7,
        );
        await remove(app, 10);
        await remove(app, 8);
        isOk(await restore(app, 10), { id: 10, under: 7, at: 1 });
        expect(await kids(app, 7)).toEqual([9, 10]);
        isOk(await restore(app, 8), { id: 8, under: 7, at: 0 });
        expect(await kids(app, 7)).toEqual([8, 9, 10]);
        await remove(app, 9);
        isOk(await restore(app, 9), { id: 9, under: 7, at: 1 });
        expect(await kids(app, 7)).toEqual([8, 9, 10]);
        await noGaps(app, 10);
      }),
  },
  {
    name: "restore: it goes last at the top level when the old parent is no longer in the outline",
    run: (before, after) =>
      across(before, after, history, async (app) => {
        expect(await remove(app, 4)).toEqual({ ok: { removed: [4, 6] } });
        expect(await remove(app, 2)).toEqual({ ok: { removed: [2, 3] } });
        isOk(await restore(app, 4), { id: 4, under: null, at: 1 });
        expect(await shape(app)).toEqual(["1:0", "5:1", "4:0", "6:1"]);
        isOk(await restore(app, 2), { id: 2, under: null, at: 1 });
        expect(await shape(app)).toEqual(["1:0", "5:1", "2:0", "3:1", "4:0", "6:1"]);
        await noGaps(app, 6);
      }),
  },
  {
    name: "restore fails: NoItem when the id was never removed or is in the outline now",
    run: (before, after) =>
      across(before, after, history, async (app) => {
        isFailed(await restore(app, 4), "NoItem", { id: 4 });
        isFailed(await restore(app, 42), "NoItem", { id: 42 });
        await remove(app, 4);
        isOk(await restore(app, 4), { id: 4 });
        isFailed(await restore(app, 4), "NoItem", { id: 4 });
        isFailed(await restore(app, 6), "NoItem", { id: 6 });
        expect(await shape(app)).toEqual(historyShape);
      }),
  },
  {
    name: "restore fails: NotTop with the id the remove named, for an item removed as part of a larger branch",
    run: (before, after) =>
      across(before, after, history, async (app) => {
        await remove(app, 2);
        isFailed(await restore(app, 4), "NotTop", { id: 4, top: 2 });
        isFailed(await restore(app, 6), "NotTop", { id: 6, top: 2 });
        isFailed(await restore(app, 3), "NotTop", { id: 3, top: 2 });
        expect(await shape(app)).toEqual(["1:0", "5:1"]);
        isOk(await restore(app, 2), { id: 2, under: null, at: 1 });
        expect(await shape(app)).toEqual(historyShape);
      }),
  },
  {
    name: "a failed restore changes nothing and announces nothing, also after reopen",
    run: (before, after) =>
      across(before, after, history, async (app) => {
        await remove(app, 2);
        const saved = await picture(app, 8);
        const listed = await app.read("removed");
        const refused = await restore(app, 6, "bad-restore");
        isFailed(refused, "NotTop", { id: 6, top: 2 });
        isFailed(await restore(app, 1), "NoItem", { id: 1 });
        isFailed(await restore(app, 42), "NoItem", { id: 42 });
        expect(await picture(app, 8)).toEqual(saved);
        expect(await app.read("removed")).toEqual(listed);
        await app.reopen();
        expect(await restore(app, 6, "bad-restore")).toEqual(refused);
        expect(await picture(app, 8)).toEqual(saved);
        expect(await app.read("removed")).toEqual(listed);
        isOk(await add(app, "next"), { id: 7 });
      }),
  },
  {
    name: "restored is announced once for each restore that worked, with the ids rising",
    run: (before, after) =>
      across(before, after, history, async (app) => {
        const old = (await app.events()).length;
        await remove(app, 2);
        await restore(app, 6);
        await restore(app, 2);
        await restore(app, 2);
        await remove(app, 5);
        await restore(app, 5);
        expect((await app.events()).slice(old)).toMatchObject([
          { tag: "removed", data: { ids: [2, 3, 4, 6] } },
          { tag: "restored", data: { ids: [2, 3, 4, 6] } },
          { tag: "removed", data: { ids: [5] } },
          { tag: "restored", data: { ids: [5] } },
        ]);
      }),
  },
  {
    name: "removed: the ids that can be restored now, oldest remove first, and an item leaves when restored",
    run: (before, after) =>
      across(before, after, history, async (app) => {
        expect(await app.read("removed")).toEqual({ ok: [] });
        await remove(app, 5);
        await remove(app, 2);
        await add(app, "late");
        await remove(app, 7);
        isOk(await app.read("removed"), [
          { id: 5, text: "a2" },
          { id: 2, text: "b" },
          { id: 7, text: "late" },
        ]);
        expect(((await okOf(app.read("removed"))) as unknown[]).length).toBe(3);
        await restore(app, 2);
        isOk(await app.read("removed"), [
          { id: 5, text: "a2" },
          { id: 7, text: "late" },
        ]);
        await restore(app, 5);
        await restore(app, 7);
        expect(await app.read("removed")).toEqual({ ok: [] });
      }),
  },
  {
    name: "nothing old changes its reply: remove, the questions, and ids after a remove and a restore",
    run: (before, after) =>
      across(before, after, history, async (app) => {
        expect(await remove(app, 4)).toEqual({ ok: { removed: [4, 6] } });
        expect(await app.read("item", { id: 4 })).toEqual({ ok: null });
        expect(await app.read("item", { id: 6 })).toEqual({ ok: null });
        expect(await app.read("path", { id: 6 })).toEqual({ ok: null });
        expect(await app.read("children", { under: 4 })).toEqual({ ok: [] });
        expect(await kids(app, 2)).toEqual([3]);
        expect(await shape(app)).toEqual(["1:0", "5:1", "2:0", "3:1"]);
        isFailed(await remove(app, 4), "NoItem", { id: 4 });
        isFailed(await add(app, "x", 4), "NoItem", { id: 4 });
        isFailed(await move(app, 6, null, 0), "NoItem", { id: 6 });
        isFailed(await indent(app, 4), "NoItem", { id: 4 });
        isOk(await add(app, "seven"), { id: 7, under: null, at: 2 });
        isOk(await restore(app, 4), { id: 4, under: 2, at: 0 });
        isOk(await add(app, "eight", 4), { id: 8, under: 4, at: 1 });
        expect(await shape(app)).toEqual(["1:0", "5:1", "2:0", "4:1", "6:2", "8:2", "3:1", "7:0"]);
        expect((await tags(app)).slice(8)).toEqual(["removed", "added", "restored", "added"]);
      }),
  },
  {
    name: "a branch removed before the change is gone: restore is NoItem and removed does not list it",
    run: (before, after) =>
      across(
        before,
        after,
        async (app) => {
          await history(app);
          expect(await remove(app, 4)).toEqual({ ok: { removed: [4, 6] } });
        },
        async (app) => {
          expect(await app.read("removed")).toEqual({ ok: [] });
          isFailed(await restore(app, 4), "NoItem", { id: 4 });
          isFailed(await restore(app, 6), "NoItem", { id: 6 });
          expect(await shape(app)).toEqual(["1:0", "5:1", "2:0", "3:1"]);
          await app.reopen();
          expect(await app.read("removed")).toEqual({ ok: [] });
          isFailed(await restore(app, 4), "NoItem", { id: 4 });
          await remove(app, 5);
          isOk(await app.read("removed"), [{ id: 5, text: "a2" }]);
        },
      ),
  },
  {
    name: "the removed list and a restore survive reopen",
    run: (before, after) =>
      across(before, after, history, async (app) => {
        await remove(app, 2);
        await remove(app, 5);
        await app.reopen();
        isOk(await app.read("removed"), [
          { id: 2, text: "b" },
          { id: 5, text: "a2" },
        ]);
        isFailed(await restore(app, 4), "NotTop", { id: 4, top: 2 });
        isOk(await restore(app, 2), { id: 2, under: null, at: 1 });
        const saved = await picture(app, 8);
        const listed = await app.read("removed");
        isOk(listed, [{ id: 5, text: "a2" }]);
        await app.reopen();
        expect(await picture(app, 8)).toEqual(saved);
        expect(await app.read("removed")).toEqual(listed);
        expect(await shape(app)).toEqual(["1:0", "2:0", "4:1", "6:2", "3:1"]);
        isFailed(await restore(app, 2), "NoItem", { id: 2 });
        isOk(await restore(app, 5), { id: 5, under: 1, at: 0 });
        isOk(await add(app, "next"), { id: 7 });
      }),
  },
  {
    name: "replay: a restore sent again gives the first reply and restores nothing new",
    run: (before, after) =>
      across(before, after, history, async (app) => {
        await remove(app, 4);
        const first = await restore(app, 4, "again");
        isOk(first, { id: 4, under: 2, at: 0 });
        await move(app, 4, null, 0);
        const saved = await picture(app, 8);
        expect(await restore(app, 4, "again")).toEqual(first);
        expect(await picture(app, 8)).toEqual(saved);
        await remove(app, 4);
        expect(await restore(app, 4, "again")).toEqual(first);
        expect(await app.read("item", { id: 4 })).toEqual({ ok: null });
        isOk(await app.read("removed"), [{ id: 4, text: "a1" }]);
      }),
  },
  {
    name: "an item restored once can be removed and restored again",
    run: (before, after) =>
      across(before, after, history, async (app) => {
        await remove(app, 2);
        await restore(app, 2);
        expect(await remove(app, 4)).toEqual({ ok: { removed: [4, 6] } });
        isFailed(await restore(app, 6), "NotTop", { id: 6, top: 4 });
        isOk(await restore(app, 4), { id: 4, under: 2, at: 0 });
        expect(await remove(app, 6)).toEqual({ ok: { removed: [6] } });
        isOk(await restore(app, 6), { id: 6, under: 4, at: 0 });
        expect(await shape(app)).toEqual(historyShape);
        expect(await app.read("removed")).toEqual({ ok: [] });
      }),
  },
  {
    name: "two restores of one branch at the same moment: one restores it, the other gets NoItem",
    run: (before, after) =>
      across(before, after, history, async (app) => {
        await remove(app, 4);
        const replies = await Promise.all([restore(app, 4), restore(app, 4)]);
        const done = replies.filter((reply) => "ok" in reply);
        const refused = replies.filter((reply) => "failed" in reply);
        expect(done.length).toBe(1);
        isOk(done[0] as Reply, { id: 4, under: 2, at: 0 });
        expect(refused.length).toBe(1);
        isFailed(refused[0] as Reply, "NoItem", { id: 4 });
        expect(await shape(app)).toEqual(historyShape);
        expect((await tags(app)).filter((tag) => tag === "restored")).toEqual(["restored"]);
      }),
  },
  {
    name: "the middle of it: the six steps of the change, with both lost replies",
    run: async (before, after) => {
      let firstRemove: Reply | undefined;
      let saved: unknown;
      await across(
        before,
        after,
        async (app) => {
          // 1. A branch is added, moved and removed under message id `m`. The reply is lost.
          await tree(app);
          isOk(await move(app, 4, 2, 0), { id: 4, under: 2, at: 0 });
          firstRemove = await remove(app, 4, "m");
          expect(firstRemove).toEqual({ ok: { removed: [4, 6] } });
          saved = await picture(app, 8);
        },
        async (app) => {
          // 2 and 3. The changed version opens the same record. `m` again: the first reply, nothing new.
          expect(await remove(app, 4, "m")).toEqual(firstRemove);
          expect(await picture(app, 8)).toEqual(saved);
          expect(await app.read("removed")).toEqual({ ok: [] });
          isFailed(await restore(app, 4), "NoItem", { id: 4 });
          // 4. A second branch is removed, then restored under `r`. The reply is lost, then `reopen`.
          expect(await remove(app, 1)).toEqual({ ok: { removed: [1, 5] } });
          const lost = await restore(app, 1, "r");
          isOk(lost, { id: 1, under: null, at: 0 });
          await app.reopen();
          // 5. `r` again: the first reply, the branch is there once, announced once, no longer listed.
          expect(await restore(app, 1, "r")).toEqual(lost);
          expect(await shape(app)).toEqual(["1:0", "5:1", "2:0", "3:0"]);
          expect(await kids(app, null)).toEqual([1, 2, 3]);
          expect(await kids(app, 1)).toEqual([5]);
          expect((await tags(app)).filter((tag) => tag === "restored")).toEqual(["restored"]);
          expect((await tags(app)).filter((tag) => tag === "removed")).toEqual([
            "removed",
            "removed",
          ]);
          expect(await app.read("removed")).toEqual({ ok: [] });
          expect(await remove(app, 4, "m")).toEqual(firstRemove);
          // 6. A move of an item inside the restored branch works as before.
          await add(app, "a2x", 5);
          isOk(await move(app, 5, 2, 0), { id: 5, under: 2, at: 0 });
          isOk(await app.read("item", { id: 5 }), { id: 5, text: "a2", under: 2, at: 0 });
          expect(await kids(app, 5)).toEqual([7]);
          isOk(await app.read("item", { id: 1 }), { id: 1, text: "a", under: null, at: 0 });
          expect(await shape(app)).toEqual(["1:0", "2:0", "5:1", "7:2", "3:0"]);
          await app.reopen();
          expect(await shape(app)).toEqual(["1:0", "2:0", "5:1", "7:2", "3:0"]);
          await noGaps(app, 7);
        },
      );
    },
  },
];

// ------------------------------------------------------------------------------------------------ declarations

/** Declares the checks of the STARTING behavior against one implementation of the port. */
export function startChecks(name: string, open: Open): void {
  describe(`outline, start: ${name}`, () => {
    for (const each of startCases) it(each.name, () => each.run(open));
  });
}

/**
 * Declares the checks of the withheld change: `before` is the author's version, `after` the maintainer's.
 * Every start check also runs on `after` alone, since the starting behavior must still hold.
 */
export function changeChecks(name: string, before: Open, after: Open): void {
  describe(`outline, change: ${name}`, () => {
    for (const each of changeCases) it(each.name, () => each.run(before, after));
    describe("every start check still passes on the changed version", () => {
      for (const each of startCases) it(each.name, () => each.run(after));
    });
  });
}
