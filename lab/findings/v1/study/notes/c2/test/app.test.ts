import { expect, it } from "vitest";

import { folder } from "../../../../test/kit.ts";
import { open } from "../open.ts";

it("saves, connects late, matches, and survives a reopen", async () => {
  const app = await open(folder());
  expect(await app.send("a", "save", { text: "see src/a.ts" })).toEqual({
    ok: { id: 1, text: "see src/a.ts" },
  });
  expect(await app.send("b", "save", { text: "  " })).toEqual({
    failed: { tag: "Empty", data: {} },
  });
  expect(await app.send("c", "changed", { path: "src/a.ts" })).toMatchObject({
    failed: { tag: "NotConnected" },
  });
  expect(await app.send("d", "connect", {})).toEqual({ ok: { heard: 1 } });
  await app.send("e", "save", { text: "also src/a.ts here" });
  expect(await app.send("f", "changed", { path: "src/a.ts" })).toEqual({
    ok: { path: "src/a.ts", notes: [1, 2] },
  });
  await app.send("g", "save", { text: "other" });
  await app.reopen();
  expect(await app.send("a", "save", { text: "see src/a.ts" })).toEqual({
    ok: { id: 1, text: "see src/a.ts" },
  });
  expect(await app.send("f", "changed", { path: "src/a.ts" })).toEqual({
    ok: { path: "src/a.ts", notes: [1, 2] },
  });
  expect(await app.read("search", { word: "also" })).toEqual({ ok: [2] });
  expect(await app.read("about", { path: "src/a.ts" })).toEqual({
    ok: { path: "src/a.ts", notes: [1, 2] },
  });
  expect(await app.read("about", { path: "nope" })).toEqual({ ok: null });
  expect(((await app.read("notes")) as any).ok.length).toBe(3);
  expect(await app.events()).toEqual([
    { tag: "saved", data: { id: 1 } },
    { tag: "saved", data: { id: 2 } },
    { tag: "matched", data: { path: "src/a.ts", notes: [1, 2] } },
    { tag: "saved", data: { id: 3 } },
  ]);
  await app.close();
});
