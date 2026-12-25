import { expect, it } from "vitest";

import { folder } from "../../../../test/kit.ts";
import { open } from "../open.ts";

it("claims, cancels, answers questions, and keeps all of it across a reopen", async () => {
  const app = await open(folder());
  const slot = { room: "oak", hour: 9 };
  expect(await app.send("m1", "claim", { ...slot, who: "ann" })).toEqual({
    ok: { ...slot, who: "ann" },
  });
  expect(await app.send("m2", "claim", { ...slot, who: "ann" })).toEqual({
    ok: { ...slot, who: "ann" },
  });
  expect(await app.send("m3", "claim", { ...slot, who: "bob" })).toEqual({
    failed: { tag: "Taken", data: { by: "ann" } },
  });
  expect(await app.send("m4", "claim", { room: "oak", hour: 7.5, who: "bob" })).toEqual({
    failed: { tag: "Closed", data: { hour: 7.5 } },
  });
  expect(await app.send("m5", "cancel", { ...slot, who: "bob" })).toEqual({
    failed: { tag: "NotYours", data: { by: "ann" } },
  });
  expect(await app.send("m6", "cancel", { room: "oak", hour: 10, who: "bob" })).toEqual({
    failed: { tag: "NotHeld" },
  });
  expect(await app.send("m7", "claim", { room: "ash", hour: 8, who: "ann" })).toHaveProperty("ok");
  expect(await app.read("holder", slot)).toEqual({ ok: "ann" });
  expect(await app.read("mine", { who: "ann" })).toEqual({ ok: [{ room: "ash", hour: 8 }, slot] });
  expect(await app.read("free", { room: "oak" })).toEqual({
    ok: [8, 10, 11, 12, 13, 14, 15, 16, 17],
  });
  await app.reopen();
  expect(await app.send("m3", "claim", { ...slot, who: "bob" })).toEqual({
    failed: { tag: "Taken", data: { by: "ann" } },
  });
  expect(await app.send("m8", "cancel", { ...slot, who: "ann" })).toEqual({ ok: slot });
  expect(await app.send("m1", "claim", { ...slot, who: "ann" })).toEqual({
    ok: { ...slot, who: "ann" },
  });
  expect(await app.read("holder", slot)).toEqual({ ok: null });
  expect(await app.events()).toEqual([
    { tag: "claimed", data: { ...slot, who: "ann" } },
    { tag: "claimed", data: { room: "ash", hour: 8, who: "ann" } },
    { tag: "freed", data: slot },
  ]);
  await app.close();
});

it("gives the last free hour of a room to one of two people who claim it at once", async () => {
  const app = await open(folder());
  for (let hour = 8; hour < 17; hour++)
    await app.send(`fill-${hour}`, "claim", { room: "oak", hour, who: "ann" });
  const last = { room: "oak", hour: 17 };
  const replies = await Promise.all([
    app.send("a", "claim", { ...last, who: "ann" }),
    app.send("b", "claim", { ...last, who: "bob" }),
  ]);
  const winner = "ok" in replies[0]! ? "ann" : "bob";
  expect(replies.filter((reply) => "ok" in reply)).toEqual([{ ok: { ...last, who: winner } }]);
  expect(replies.filter((reply) => "failed" in reply)).toEqual([
    { failed: { tag: "Taken", data: { by: winner } } },
  ]);
  expect(await app.read("free", { room: "oak" })).toEqual({ ok: [] });
  expect((await app.events()).length).toBe(10);
  await app.close();
});

it("refuses a payload that does not fit, and keeps nothing of it", async () => {
  const app = await open(folder());
  const reply = await app.send("bad", "claim", { room: "oak", hour: "nine", who: "ann" });
  expect(reply).toHaveProperty("failed");
  expect(await app.send("nope", "book", {})).toEqual({ failed: { tag: "UnknownInput" } });
  expect(await app.read("nope")).toEqual({ failed: { tag: "UnknownQuestion" } });
  expect(await app.events()).toEqual([]);
  await app.close();
});
