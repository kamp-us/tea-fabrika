/** Edges of the inbox, through its `open` and the public port alone. */
import { expect, it } from "vitest";

import { folder } from "../../../../test/kit.ts";
import { open } from "../open.ts";

it("refuses a payload of the wrong shape, changes nothing, and says the same again for the same id", async () => {
  const app = await open(folder());
  await app.send("1", "ask", { build: "a", who: "ann" });
  await app.send("2", "result", { build: "a", outcome: "passed" });
  const first = await app.send("3", "snooze", { build: "a", who: "ann", until: "soon" });
  expect(first).toHaveProperty("failed");
  expect(await app.send("3", "snooze", { build: "a", who: "ann", until: "soon" })).toEqual(first);
  expect(await app.send("4", "snooze", { build: "a", who: "ann", until: -1 })).toEqual({
    failed: { tag: "BadTime", data: { until: -1 } },
  });
  expect(await app.read("inbox")).toHaveProperty("failed");
  expect(await app.read("inbox", { now: 0 })).toEqual({ ok: [{ build: "a", outcome: "passed" }] });
  expect((await app.events()).length).toBe(2);
});

it("gives a ready build to one of two people, and lets anyone snooze or close a ready build", async () => {
  const app = await open(folder());
  await app.send("1", "ask", { build: "a", who: "ann" });
  await app.send("2", "result", { build: "a", outcome: "failed" });
  expect(await app.send("3", "snooze", { build: "a", who: "cat", until: 3 })).toEqual({
    ok: { build: "a", until: 3 },
  });
  expect(await app.send("4", "snooze", { build: "a", who: "bob", until: 3 })).toEqual({
    ok: { build: "a", until: 3 },
  });
  expect(await app.read("inbox", { now: 2 })).toEqual({ ok: [] });
  const [one, two] = await Promise.all([
    app.send("5", "take", { build: "a", who: "bob" }),
    app.send("6", "take", { build: "a", who: "cat" }),
  ]);
  expect([one, two].filter((reply) => "ok" in reply).length).toBe(1);
  await app.reopen();
  expect(await app.send("5", "take", { build: "a", who: "bob" })).toEqual(one);
  expect((await app.events()).map(({ tag }) => tag)).toEqual([
    "asked",
    "finished",
    "snoozed",
    "taken",
  ]);
  await app.close();
});
