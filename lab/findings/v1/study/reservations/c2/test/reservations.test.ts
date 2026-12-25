import { expect, it } from "vitest";

import { folder } from "../../../../test/kit.ts";
import { open } from "../open.ts";

it("claims, refuses, cancels, and survives a reopen", async () => {
  const app = await open(folder());
  const slot = { room: "oak", hour: 9 };
  expect(await app.send("m1", "claim", { ...slot, who: "ann" })).toEqual({
    ok: { ...slot, who: "ann" },
  });
  expect(await app.send("m2", "claim", { ...slot, who: "bob" })).toEqual({
    failed: { tag: "Taken", data: { by: "ann" } },
  });
  expect(await app.send("m3", "claim", { room: "oak", hour: 7, who: "bob" })).toEqual({
    failed: { tag: "Closed", data: { hour: 7 } },
  });
  expect(await app.send("m4", "cancel", { ...slot, who: "bob" })).toEqual({
    failed: { tag: "NotYours", data: { by: "ann" } },
  });
  await app.reopen();
  expect(await app.send("m1", "claim", { ...slot, who: "ann" })).toEqual({
    ok: { ...slot, who: "ann" },
  });
  expect(await app.read("holder", slot)).toEqual({ ok: "ann" });
  expect(await app.read("mine", { who: "ann" })).toEqual({ ok: [slot] });
  expect(await app.read("free", { room: "oak" })).toEqual({
    ok: [8, 10, 11, 12, 13, 14, 15, 16, 17],
  });
  expect(await app.send("m5", "cancel", { ...slot, who: "ann" })).toEqual({ ok: slot });
  expect(await app.send("m6", "cancel", { ...slot, who: "ann" })).toMatchObject({
    failed: { tag: "NotHeld" },
  });
  expect(await app.events()).toEqual([
    { tag: "claimed", data: { ...slot, who: "ann" } },
    { tag: "freed", data: slot },
  ]);
  await app.close();
});

it("gives one ok and one Taken for the last free hour, in either order", async () => {
  for (const order of [
    ["ann", "bob"],
    ["bob", "ann"],
  ]) {
    const app = await open(folder());
    for (let hour = 8; hour < 17; hour++)
      await app.send(`fill-${hour}`, "claim", { room: "oak", hour, who: "cat" });
    const replies = await Promise.all(
      order.map((who) => app.send(`last-${who}`, "claim", { room: "oak", hour: 17, who })),
    );
    expect(replies.filter((reply) => "ok" in reply)).toHaveLength(1);
    expect(
      replies.filter((reply) => "failed" in reply && reply.failed.tag === "Taken"),
    ).toHaveLength(1);
    expect(await app.read("free", { room: "oak" })).toEqual({ ok: [] });
    await app.reopen();
    expect(await app.send("m-bad", "claim", { room: "oak", hour: 9.5, who: "ann" })).toEqual({
      failed: { tag: "Closed", data: { hour: 9.5 } },
    });
    expect(await app.events()).toHaveLength(10);
    await app.close();
  }
});
