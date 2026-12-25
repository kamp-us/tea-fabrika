import { describe, expect, it } from "vitest";

import { folder } from "../../../../../test/kit.ts";
import { open } from "../open.ts";

const start = async () => {
  const app = await open(folder());
  let n = 0;
  return { ...app, say: (input: string, payload: unknown) => app.send(`m${n++}`, input, payload) };
};
const ids = async (app: Awaited<ReturnType<typeof start>>, under: number | null) =>
  ((await app.read("children", { under })) as { ok: Array<{ id: number }> }).ok.map((c) => c.id);

describe("the outline", () => {
  it("adds items, hands out rising ids and answers the questions", async () => {
    const app = await start();
    expect(await app.say("add", { text: "a", under: null })).toEqual({
      ok: { id: 1, text: "a", under: null, at: 0 },
    });
    expect(await app.say("add", { text: "b", under: 1 })).toEqual({
      ok: { id: 2, text: "b", under: 1, at: 0 },
    });
    expect(await app.say("add", { text: " ", under: null })).toEqual({ failed: { tag: "Empty" } });
    expect(await app.say("add", { text: "c", under: 9 })).toEqual({
      failed: { tag: "NoItem", data: { id: 9 } },
    });
    expect(await app.say("add", { text: "c", under: null })).toEqual({
      ok: { id: 3, text: "c", under: null, at: 1 },
    });
    expect(await app.read("item", { id: 2 })).toEqual({
      ok: { id: 2, text: "b", under: 1, at: 0 },
    });
    expect(await app.read("item", { id: 7 })).toEqual({ ok: null });
    expect(await app.read("path", { id: 2 })).toEqual({ ok: [1, 2] });
    expect(await app.read("path", { id: 7 })).toEqual({ ok: null });
    expect(await app.read("children", { under: 7 })).toEqual({ ok: [] });
    expect(await app.read("outline")).toEqual({
      ok: [
        { id: 1, text: "a", depth: 0 },
        { id: 2, text: "b", depth: 1 },
        { id: 3, text: "c", depth: 0 },
      ],
    });
  });

  it("moves an item to a position, and checks the failures in order", async () => {
    const app = await start();
    for (const text of ["1", "2", "3"]) await app.say("add", { text, under: null });
    expect(await app.say("move", { id: 1, under: null, at: 3 })).toEqual({
      failed: { tag: "NoPlace", data: { at: 3, most: 2 } },
    });
    expect(await app.say("move", { id: 1, under: null, at: 2 })).toEqual({
      ok: { id: 1, under: null, at: 2 },
    });
    expect(await ids(app, null)).toEqual([2, 3, 1]);
    expect(await app.say("move", { id: 1, under: null, at: 2 })).toEqual({
      ok: { id: 1, under: null, at: 2 },
    });
    expect(await app.say("move", { id: 8, under: 9, at: 0 })).toEqual({
      failed: { tag: "NoItem", data: { id: 8 } },
    });
    expect(await app.say("move", { id: 1, under: 9, at: 0 })).toEqual({
      failed: { tag: "NoItem", data: { id: 9 } },
    });
    expect(await app.say("move", { id: 1, under: 1, at: 0 })).toEqual({
      failed: { tag: "Cycle", data: { id: 1, under: 1 } },
    });
    expect(await app.say("move", { id: 2, under: 3, at: 0 })).toEqual({
      ok: { id: 2, under: 3, at: 0 },
    });
    expect(await app.say("move", { id: 3, under: 2, at: 0 })).toEqual({
      failed: { tag: "Cycle", data: { id: 3, under: 2 } },
    });
    expect(await app.say("move", { id: 1, under: null, at: 0.5 })).toEqual({
      failed: { tag: "NoPlace", data: { at: 0.5, most: 1 } },
    });
    expect((await app.events()).filter((event) => event.tag === "moved")).toEqual([
      { tag: "moved", data: { id: 1, under: null, at: 2 } },
      { tag: "moved", data: { id: 2, under: 3, at: 0 } },
    ]);
  });

  it("indents under the sibling above and removes a whole branch", async () => {
    const app = await start();
    for (const text of ["1", "2", "3"]) await app.say("add", { text, under: null });
    await app.say("add", { text: "4", under: 2 });
    expect(await app.say("indent", { id: 1 })).toEqual({
      failed: { tag: "NoSiblingAbove", data: { id: 1 } },
    });
    expect(await app.say("indent", { id: 2 })).toEqual({ ok: { id: 2, under: 1, at: 0 } });
    expect(await ids(app, 2)).toEqual([4]);
    expect(await app.read("path", { id: 4 })).toEqual({ ok: [1, 2, 4] });
    expect(await app.say("remove", { id: 1 })).toEqual({ ok: { removed: [1, 2, 4] } });
    expect(await app.say("remove", { id: 1 })).toEqual({
      failed: { tag: "NoItem", data: { id: 1 } },
    });
    expect(await ids(app, null)).toEqual([3]);
    expect(await app.say("add", { text: "5", under: null })).toMatchObject({
      ok: { id: 5, at: 1 },
    });
  });

  it("gives the first reply to a message sent again, and keeps everything over a reopen", async () => {
    const app = await start();
    const first = await app.send("x", "add", { text: "a", under: null });
    await app.send("y", "remove", { id: 1 });
    expect(await app.send("x", "add", { text: "a", under: null })).toEqual(first);
    const bad = await app.send("z", "remove", { id: 1 });
    await app.say("add", { text: "b", under: null });
    const before = await app.events();
    await app.reopen();
    expect(await app.send("x", "add", { text: "a", under: null })).toEqual(first);
    expect(await app.send("z", "remove", { id: 1 })).toEqual(bad);
    expect(await app.events()).toEqual(before);
    expect(before.map((event) => event.tag)).toEqual(["added", "removed", "added"]);
    expect(await app.read("outline")).toEqual({ ok: [{ id: 2, text: "b", depth: 0 }] });
    expect(await app.say("add", { text: "c", under: null })).toMatchObject({ ok: { id: 3 } });
  });

  it("never holds a loop when two moves cross", async () => {
    const app = await start();
    for (const text of ["a", "b"]) await app.say("add", { text, under: null });
    const replies = await Promise.all([
      app.say("move", { id: 1, under: 2, at: 0 }),
      app.say("move", { id: 2, under: 1, at: 0 }),
    ]);
    expect(replies.filter((reply) => "ok" in reply)).toHaveLength(1);
    expect(
      replies.filter((reply) => "failed" in reply && reply.failed.tag === "Cycle"),
    ).toHaveLength(1);
    expect(((await app.read("outline")) as { ok: Array<unknown> }).ok).toHaveLength(2);
  });
});
