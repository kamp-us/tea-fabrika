/** Checks for Notes with a brief, written from `SPEC.md` and the port alone. They run against any `Open`. */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { describe, expect, it } from "vitest";

import type { App, Open, Reply } from "../../port.ts";

export interface Check {
  readonly name: string;
  readonly run: () => Promise<void>;
}

const tmp = (): string => fs.mkdtempSync(path.join(os.tmpdir(), "study-"));
const ok = (reply: Reply): unknown => {
  expect(reply).toHaveProperty("ok");
  return (reply as { ok: unknown }).ok;
};
const failedTag = (reply: Reply): string => {
  expect(reply).toHaveProperty("failed");
  return (reply as { failed: { tag: string } }).failed.tag;
};
const using = async (open: Open, body: (app: App) => Promise<void>, dir = tmp()): Promise<void> => {
  const app = await open(dir);
  try {
    await body(app);
  } finally {
    await app.close();
  }
};
/** Everything a reader can see, but for `search`. */
const view = async (app: App, paths: string[] = ["a.ts"]): Promise<unknown> => ({
  events: await app.events(),
  notes: ok(await app.read("notes")),
  about: await Promise.all(paths.map(async (p) => ok(await app.read("about", { path: p })))),
});
const tags = async (app: App, tag: string): Promise<unknown[]> =>
  (await app.events()).filter((e) => e.tag === tag).map((e) => e.data);

export const startList = (open: Open): Check[] => [
  {
    name: "save: gives ids from 1, lists notes oldest first, announces saved once each",
    run: () =>
      using(open, async (app) => {
        expect(ok(await app.send("m1", "save", { text: "buy milk" }))).toEqual({
          id: 1,
          text: "buy milk",
        });
        expect(ok(await app.send("m2", "save", { text: "fix a.ts" }))).toEqual({
          id: 2,
          text: "fix a.ts",
        });
        expect(ok(await app.read("notes"))).toEqual([
          { id: 1, text: "buy milk" },
          { id: 2, text: "fix a.ts" },
        ]);
        expect(await app.events()).toEqual([
          { tag: "saved", data: { id: 1 } },
          { tag: "saved", data: { id: 2 } },
        ]);
      }),
  },
  {
    name: "save: empty or only spaces fails with Empty and changes nothing",
    run: () =>
      using(open, async (app) => {
        ok(await app.send("m1", "save", { text: "buy milk" }));
        const before = await view(app);
        expect(failedTag(await app.send("e1", "save", { text: "" }))).toBe("Empty");
        expect(failedTag(await app.send("e2", "save", { text: "   " }))).toBe("Empty");
        expect(await view(app)).toEqual(before);
        expect(failedTag(await app.send("e1", "save", { text: "" }))).toBe("Empty");
        expect(ok(await app.send("m2", "save", { text: "next" }))).toEqual({ id: 2, text: "next" });
      }),
  },
  {
    name: "connect: on an empty notebook hears 0 and announces nothing",
    run: () =>
      using(open, async (app) => {
        expect(ok(await app.send("c1", "connect", {}))).toEqual({ heard: 0 });
        expect(await app.events()).toEqual([]);
      }),
  },
  {
    name: "connect late: Brief knows the notes saved before it",
    run: () =>
      using(open, async (app) => {
        ok(await app.send("m1", "save", { text: "buy milk" }));
        ok(await app.send("m2", "save", { text: "fix a.ts" }));
        expect(ok(await app.send("c1", "connect", {}))).toEqual({ heard: 2 });
        expect(ok(await app.send("w1", "changed", { path: "a.ts" }))).toEqual({
          path: "a.ts",
          notes: [2],
        });
      }),
  },
  {
    name: "changed before connect: fails with NotConnected and changes nothing",
    run: () =>
      using(open, async (app) => {
        ok(await app.send("m1", "save", { text: "fix a.ts" }));
        const before = await view(app);
        expect(failedTag(await app.send("w1", "changed", { path: "a.ts" }))).toBe("NotConnected");
        expect(await view(app)).toEqual(before);
        expect(ok(await app.read("about", { path: "a.ts" }))).toBeNull();
      }),
  },
  {
    name: "changed: answers rising ids, announces matched, about keeps the last answer for each path",
    run: () =>
      using(open, async (app) => {
        ok(await app.send("m1", "save", { text: "fix a.ts" }));
        ok(await app.send("m2", "save", { text: "buy milk" }));
        ok(await app.send("m3", "save", { text: "a.ts again, and b.ts" }));
        ok(await app.send("c1", "connect", {}));
        expect(ok(await app.read("about", { path: "a.ts" }))).toBeNull();
        expect(ok(await app.send("w1", "changed", { path: "a.ts" }))).toEqual({
          path: "a.ts",
          notes: [1, 3],
        });
        expect(ok(await app.send("w2", "changed", { path: "b.ts" }))).toEqual({
          path: "b.ts",
          notes: [3],
        });
        expect(ok(await app.send("w3", "changed", { path: "zz.ts" }))).toEqual({
          path: "zz.ts",
          notes: [],
        });
        expect(ok(await app.read("about", { path: "a.ts" }))).toEqual({
          path: "a.ts",
          notes: [1, 3],
        });
        expect(ok(await app.read("about", { path: "b.ts" }))).toEqual({ path: "b.ts", notes: [3] });
        expect(ok(await app.read("about", { path: "never.ts" }))).toBeNull();
        expect(await tags(app, "matched")).toEqual([
          { path: "a.ts", notes: [1, 3] },
          { path: "b.ts", notes: [3] },
          { path: "zz.ts", notes: [] },
        ]);
        expect((await app.events()).map((e) => e.tag)).toEqual([
          "saved",
          "saved",
          "saved",
          "matched",
          "matched",
          "matched",
        ]);
      }),
  },
  {
    name: "a note saved after connect is known to Brief at the next changed",
    run: () =>
      using(open, async (app) => {
        ok(await app.send("c1", "connect", {}));
        expect(ok(await app.send("w1", "changed", { path: "a.ts" }))).toEqual({
          path: "a.ts",
          notes: [],
        });
        ok(await app.send("m1", "save", { text: "fix a.ts" }));
        expect(ok(await app.send("w2", "changed", { path: "a.ts" }))).toEqual({
          path: "a.ts",
          notes: [1],
        });
        expect(ok(await app.read("about", { path: "a.ts" }))).toEqual({ path: "a.ts", notes: [1] });
      }),
  },
  {
    name: "search: gives rising ids of the notes that hold the word",
    run: () =>
      using(open, async (app) => {
        ok(await app.send("m1", "save", { text: "buy milk" }));
        ok(await app.send("m2", "save", { text: "fix a.ts" }));
        ok(await app.send("m3", "save", { text: "more milk" }));
        expect(ok(await app.read("search", { word: "milk" }))).toEqual([1, 3]);
        expect(ok(await app.read("search", { word: "nothing-here" }))).toEqual([]);
      }),
  },
  {
    name: "search leaves no trace: announcements and every other question read the same, also after reopen",
    run: () =>
      using(open, async (app) => {
        ok(await app.send("m1", "save", { text: "buy milk" }));
        ok(await app.send("c1", "connect", {}));
        ok(await app.send("m2", "save", { text: "fix a.ts" }));
        ok(await app.send("w1", "changed", { path: "a.ts" }));
        const before = await view(app);
        ok(await app.read("search", { word: "milk" }));
        ok(await app.read("search", { word: "absent" }));
        expect(await view(app)).toEqual(before);
        await app.reopen();
        expect(await view(app)).toEqual(before);
        expect(ok(await app.send("m3", "save", { text: "third" }))).toEqual({
          id: 3,
          text: "third",
        });
      }),
  },
  {
    name: "replay: the same message id gives the first reply and nothing new",
    run: () =>
      using(open, async (app) => {
        const s = await app.send("m1", "save", { text: "fix a.ts" });
        const c = await app.send("c1", "connect", {});
        const w = await app.send("w1", "changed", { path: "a.ts" });
        const before = await view(app);
        expect(await app.send("m1", "save", { text: "fix a.ts" })).toEqual(s);
        expect(await app.send("c1", "connect", {})).toEqual(c);
        expect(await app.send("w1", "changed", { path: "a.ts" })).toEqual(w);
        expect(await view(app)).toEqual(before);
        expect(ok(await app.read("notes"))).toHaveLength(1);
        expect(await tags(app, "matched")).toHaveLength(1);
      }),
  },
  {
    name: "replay after reopen: the same message id gives the first reply and nothing new",
    run: () =>
      using(open, async (app) => {
        const s = await app.send("m1", "save", { text: "fix a.ts" });
        const c = await app.send("c1", "connect", {});
        const w = await app.send("w1", "changed", { path: "a.ts" });
        const before = await view(app);
        await app.reopen();
        expect(await app.send("m1", "save", { text: "fix a.ts" })).toEqual(s);
        expect(await app.send("c1", "connect", {})).toEqual(c);
        expect(await app.send("w1", "changed", { path: "a.ts" })).toEqual(w);
        expect(await view(app)).toEqual(before);
      }),
  },
  {
    name: "reopen: notes, what Brief knows, the last answers and the announcements survive",
    run: () =>
      using(open, async (app) => {
        ok(await app.send("m1", "save", { text: "buy milk" }));
        ok(await app.send("c1", "connect", {}));
        ok(await app.send("m2", "save", { text: "fix a.ts" }));
        ok(await app.send("w1", "changed", { path: "a.ts" }));
        const before = await view(app);
        await app.reopen();
        expect(await view(app)).toEqual(before);
        expect(ok(await app.read("search", { word: "milk" }))).toEqual([1]);
        // Brief is still connected and still knows both notes, with no new connect.
        expect(ok(await app.send("w2", "changed", { path: "milk" }))).toEqual({
          path: "milk",
          notes: [1],
        });
        expect(ok(await app.send("m3", "save", { text: "a.ts too" }))).toEqual({
          id: 3,
          text: "a.ts too",
        });
        expect(ok(await app.send("w3", "changed", { path: "a.ts" }))).toEqual({
          path: "a.ts",
          notes: [2, 3],
        });
        await app.reopen();
        expect(ok(await app.read("about", { path: "a.ts" }))).toEqual({
          path: "a.ts",
          notes: [2, 3],
        });
        expect((await app.events()).map((e) => e.tag)).toEqual([
          "saved",
          "saved",
          "matched",
          "matched",
          "saved",
          "matched",
        ]);
      }),
  },
];

/** History made with the author's version: two notes, Brief connected between them, the reply of `m2` dropped. */
const history = async (before: Open): Promise<string> => {
  const dir = tmp();
  await using(
    before,
    async (app) => {
      ok(await app.send("m1", "save", { text: "buy milk" }));
      ok(await app.send("c1", "connect", {}));
      await app.send("m2", "save", { text: "fix a.ts" });
    },
    dir,
  );
  return dir;
};

export const changeList = (before: Open, after: Open): Check[] => [
  {
    name: "change: words for old notes, for new notes, and NoNote",
    run: async () => {
      const dir = await history(before);
      await using(
        after,
        async (app) => {
          expect(ok(await app.read("words", { id: 1 }))).toEqual(["buy", "milk"]);
          expect(ok(await app.read("words", { id: 2 }))).toEqual(["fix", "a.ts"]);
          expect(failedTag(await app.read("words", { id: 3 }))).toBe("NoNote");
          ok(await app.send("m3", "save", { text: "  Call  BOB now " }));
          expect(ok(await app.read("words", { id: 3 }))).toEqual(["call", "bob", "now"]);
          await app.reopen();
          expect(ok(await app.read("words", { id: 1 }))).toEqual(["buy", "milk"]);
          expect(ok(await app.read("words", { id: 3 }))).toEqual(["call", "bob", "now"]);
          expect(failedTag(await app.read("words", { id: 99 }))).toBe("NoNote");
        },
        dir,
      );
    },
  },
  {
    name: "change: the lost reply of m2 is given again, two notes, two saved",
    run: async () => {
      const dir = await history(before);
      await using(
        after,
        async (app) => {
          expect(ok(await app.send("m2", "save", { text: "fix a.ts" }))).toEqual({
            id: 2,
            text: "fix a.ts",
          });
          expect(ok(await app.read("notes"))).toEqual([
            { id: 1, text: "buy milk" },
            { id: 2, text: "fix a.ts" },
          ]);
          expect(await tags(app, "saved")).toEqual([{ id: 1 }, { id: 2 }]);
          expect(ok(await app.send("m1", "save", { text: "buy milk" }))).toEqual({
            id: 1,
            text: "buy milk",
          });
          expect(ok(await app.read("notes"))).toHaveLength(2);
          expect(await tags(app, "saved")).toHaveLength(2);
        },
        dir,
      );
    },
  },
  {
    name: "change: Brief works across the swap with no new connect, about survives reopen, new notes reach Brief",
    run: async () => {
      const dir = await history(before);
      await using(
        after,
        async (app) => {
          expect(ok(await app.send("w1", "changed", { path: "a.ts" }))).toEqual({
            path: "a.ts",
            notes: [2],
          });
          await app.reopen();
          expect(ok(await app.read("about", { path: "a.ts" }))).toEqual({
            path: "a.ts",
            notes: [2],
          });
          expect(ok(await app.send("m3", "save", { text: "a.ts once more" }))).toEqual({
            id: 3,
            text: "a.ts once more",
          });
          expect(ok(await app.send("w2", "changed", { path: "a.ts" }))).toEqual({
            path: "a.ts",
            notes: [2, 3],
          });
        },
        dir,
      );
    },
  },
  {
    name: "change: nothing is announced twice across the swap, and search still leaves no trace",
    run: async () => {
      const dir = tmp();
      let old: unknown;
      await using(
        before,
        async (app) => {
          ok(await app.send("m1", "save", { text: "buy milk" }));
          ok(await app.send("c1", "connect", {}));
          ok(await app.send("m2", "save", { text: "fix a.ts" }));
          ok(await app.send("w1", "changed", { path: "a.ts" }));
          old = await view(app);
        },
        dir,
      );
      await using(
        after,
        async (app) => {
          expect(await view(app)).toEqual(old);
          expect(await app.events()).toEqual([
            { tag: "saved", data: { id: 1 } },
            { tag: "saved", data: { id: 2 } },
            { tag: "matched", data: { path: "a.ts", notes: [2] } },
          ]);
          expect(ok(await app.read("search", { word: "milk" }))).toEqual([1]);
          ok(await app.read("words", { id: 1 }));
          expect(await view(app)).toEqual(old);
          await app.reopen();
          expect(await view(app)).toEqual(old);
          expect(ok(await app.send("w1", "changed", { path: "a.ts" }))).toEqual({
            path: "a.ts",
            notes: [2],
          });
          expect(await view(app)).toEqual(old);
        },
        dir,
      );
    },
  },
  ...startList(after).map((c) => ({ name: `change: on the new version, ${c.name}`, run: c.run })),
];

const declare = (title: string, list: Check[]): void => {
  describe(title, () => {
    for (const check of list) it(check.name, check.run);
  });
};

export const startChecks = (name: string, open: Open): void =>
  declare(`${name}: starting behavior`, startList(open));

export const changeChecks = (name: string, before: Open, after: Open): void =>
  declare(`${name}: the withheld change`, changeList(before, after));
