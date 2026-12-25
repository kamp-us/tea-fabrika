/** The author's own tests. They reach the outline only through `open`. */
import { expect, it } from "vitest";

import { folder } from "../../../../../test/kit.ts";
import { open } from "../open.ts";

const ids = async (app: Awaited<ReturnType<typeof open>>, under: number | null) =>
  ((await app.read("children", { under })) as { ok: ReadonlyArray<{ id: number }> }).ok.map(
    ({ id }) => id,
  );

it("adds, moves, indents and removes, and announces each change once", async () => {
  const app = await open(folder());
  expect(await app.send("m1", "add", { text: "a", under: null })).toEqual({
    ok: { id: 1, text: "a", under: null, at: 0 },
  });
  await app.send("m2", "add", { text: "b", under: null });
  await app.send("m3", "add", { text: "c", under: null });
  expect(await app.send("m4", "move", { id: 1, under: null, at: 3 })).toEqual({
    failed: { tag: "NoPlace", data: { at: 3, most: 2 } },
  });
  expect(await app.send("m5", "move", { id: 1, under: null, at: 2 })).toEqual({
    ok: { id: 1, under: null, at: 2 },
  });
  expect(await ids(app, null)).toEqual([2, 3, 1]);
  // The same place again: ok, and nothing is announced.
  expect(await app.send("m6", "move", { id: 1, under: null, at: 2 })).toEqual({
    ok: { id: 1, under: null, at: 2 },
  });
  expect(await app.send("m7", "indent", { id: 2 })).toEqual({
    failed: { tag: "NoSiblingAbove", data: { id: 2 } },
  });
  expect(await app.send("m8", "indent", { id: 1 })).toEqual({ ok: { id: 1, under: 3, at: 0 } });
  expect(await app.send("m9", "move", { id: 3, under: 1, at: 0 })).toEqual({
    failed: { tag: "Cycle", data: { id: 3, under: 1 } },
  });
  expect(await app.send("m10", "add", { text: "  ", under: 9 })).toEqual({
    failed: { tag: "Empty" },
  });
  expect(await app.send("m11", "add", { text: "d", under: 9 })).toEqual({
    failed: { tag: "NoItem", data: { id: 9 } },
  });
  expect(await app.read("path", { id: 1 })).toEqual({ ok: [3, 1] });
  expect(await app.read("item", { id: 1 })).toEqual({ ok: { id: 1, text: "a", under: 3, at: 0 } });
  expect(await app.read("item", { id: 9 })).toEqual({ ok: null });
  expect(await app.read("outline")).toEqual({
    ok: [
      { id: 2, text: "b", depth: 0 },
      { id: 3, text: "c", depth: 0 },
      { id: 1, text: "a", depth: 1 },
    ],
  });
  expect(await app.send("m12", "remove", { id: 3 })).toEqual({ ok: { removed: [1, 3] } });
  expect(await app.events()).toEqual([
    { tag: "added", data: { id: 1, under: null, at: 0 } },
    { tag: "added", data: { id: 2, under: null, at: 1 } },
    { tag: "added", data: { id: 3, under: null, at: 2 } },
    { tag: "moved", data: { id: 1, under: null, at: 2 } },
    { tag: "moved", data: { id: 1, under: 3, at: 0 } },
    { tag: "removed", data: { ids: [1, 3] } },
  ]);
  await app.close();
});

it("keeps everything across a reopen, and a message sent again gives its first reply", async () => {
  const app = await open(folder());
  const first = await app.send("m1", "add", { text: "a", under: null });
  await app.send("m2", "remove", { id: 1 });
  await app.reopen();
  expect(await app.send("m1", "add", { text: "a", under: null })).toEqual(first);
  expect(await app.send("m2", "remove", { id: 1 })).toEqual({ ok: { removed: [1] } });
  expect(await app.send("m3", "add", { text: "b", under: null })).toEqual({
    ok: { id: 2, text: "b", under: null, at: 0 },
  });
  expect((await app.events()).map(({ tag }) => tag)).toEqual(["added", "removed", "added"]);
  await app.close();
});

it("lets only the first of two crossing moves through", async () => {
  const app = await open(folder());
  await app.send("m1", "add", { text: "a", under: null });
  await app.send("m2", "add", { text: "b", under: null });
  const replies = await Promise.all([
    app.send("m3", "move", { id: 1, under: 2, at: 0 }),
    app.send("m4", "move", { id: 2, under: 1, at: 0 }),
  ]);
  expect(replies.filter((reply) => "ok" in reply).length).toBe(1);
  expect(replies.filter((reply) => "failed" in reply && reply.failed.tag === "Cycle").length).toBe(
    1,
  );
  await app.close();
});

it("refuses what is not declared, and changes nothing", async () => {
  const app = await open(folder());
  expect(await app.send("m1", "nope", {})).toMatchObject({ failed: { tag: "Refused" } });
  expect(await app.send("m2", "add", { text: 5, under: null })).toMatchObject({
    failed: { tag: "Refused" },
  });
  expect(await app.read("nope")).toMatchObject({ failed: { tag: "Refused" } });
  expect(await app.read("outline")).toEqual({ ok: [] });
  expect(await app.events()).toEqual([]);
  await app.close();
});
