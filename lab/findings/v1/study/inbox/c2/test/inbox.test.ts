/** The inbox, through its `open` and the public port alone. */
import { describe, expect, it } from "vitest";

import { folder } from "../../../../test/kit.ts";
import { open } from "../open.ts";

describe("the build inbox", () => {
  it("asks, gets a result, takes, snoozes and closes", async () => {
    const app = await open(folder());
    expect(await app.send("1", "ask", { build: "web-1", who: "ann" })).toEqual({
      ok: { build: "web-1" },
    });
    expect(await app.send("2", "ask", { build: "web-1", who: "bob" })).toEqual({
      failed: { tag: "Known", data: { state: "waiting" } },
    });
    expect(await app.read("waiting")).toEqual({ ok: ["web-1"] });
    expect(await app.send("3", "take", { build: "web-1", who: "bob" })).toEqual({
      failed: { tag: "Waiting" },
    });
    expect(await app.send("4", "result", { build: "web-1", outcome: "passed" })).toEqual({
      ok: { build: "web-1", outcome: "passed" },
    });
    expect(await app.send("5", "result", { build: "web-1", outcome: "passed" })).toEqual({
      ok: { build: "web-1", outcome: "passed" },
    });
    expect(await app.send("6", "result", { build: "web-1", outcome: "failed" })).toEqual({
      failed: { tag: "Settled", data: { outcome: "passed" } },
    });
    expect(await app.read("inbox", { now: 0 })).toEqual({
      ok: [{ build: "web-1", outcome: "passed" }],
    });
    expect(await app.send("7", "take", { build: "web-1", who: "bob" })).toEqual({
      ok: { build: "web-1", who: "bob" },
    });
    expect(await app.send("8", "take", { build: "web-1", who: "cat" })).toEqual({
      failed: { tag: "Taken", data: { by: "bob" } },
    });
    expect(await app.send("9", "snooze", { build: "web-1", who: "cat", until: 5 })).toEqual({
      failed: { tag: "NotYours", data: { by: "bob" } },
    });
    expect(await app.send("10", "snooze", { build: "web-1", who: "bob", until: 1.5 })).toEqual({
      failed: { tag: "BadTime", data: { until: 1.5 } },
    });
    expect(await app.send("11", "snooze", { build: "web-1", who: "bob", until: 5 })).toEqual({
      ok: { build: "web-1", until: 5 },
    });
    expect(await app.read("mine", { who: "bob", now: 4 })).toEqual({ ok: [] });
    expect(await app.read("mine", { who: "bob", now: 5 })).toEqual({
      ok: [{ build: "web-1", outcome: "passed" }],
    });
    expect(await app.send("12", "close", { build: "web-1", who: "cat" })).toEqual({
      failed: { tag: "NotYours", data: { by: "bob" } },
    });
    expect(await app.send("13", "close", { build: "web-1", who: "bob" })).toEqual({
      ok: { build: "web-1" },
    });
    expect(await app.send("14", "close", { build: "web-1", who: "cat" })).toEqual({
      ok: { build: "web-1" },
    });
    expect(await app.read("build", { build: "web-1" })).toEqual({
      ok: {
        build: "web-1",
        who: "ann",
        state: "closed",
        outcome: "passed",
        by: "bob",
        until: null,
      },
    });
    expect(await app.read("build", { build: "none" })).toEqual({ ok: null });
    expect(await app.send("15", "take", { build: "none", who: "bob" })).toEqual({
      failed: { tag: "Unknown", data: { build: "none" } },
    });
    expect(await app.events()).toEqual([
      { tag: "asked", data: { build: "web-1", who: "ann" } },
      { tag: "finished", data: { build: "web-1", outcome: "passed" } },
      { tag: "taken", data: { build: "web-1", who: "bob" } },
      { tag: "snoozed", data: { build: "web-1", until: 5 } },
      { tag: "closed", data: { build: "web-1", by: "bob" } },
    ]);
  });

  it("keeps everything over a reopen, and gives the first reply to the same message id", async () => {
    const app = await open(folder());
    await app.send("1", "ask", { build: "b", who: "ann" });
    await app.send("2", "ask", { build: "a", who: "ann" });
    const first = await app.send("3", "ask", { build: "a", who: "ann" });
    await app.reopen();
    expect(await app.send("3", "ask", { build: "a", who: "ann" })).toEqual(first);
    expect(await app.send("1", "ask", { build: "b", who: "ann" })).toEqual({ ok: { build: "b" } });
    expect(await app.read("waiting")).toEqual({ ok: ["a", "b"] });
    expect(await app.send("4", "result", { build: "b", outcome: "failed" })).toEqual({
      ok: { build: "b", outcome: "failed" },
    });
    expect((await app.events()).map(({ tag }) => tag)).toEqual(["asked", "asked", "finished"]);
  });

  it("closes a waiting build, and then refuses its result", async () => {
    const app = await open(folder());
    await app.send("1", "ask", { build: "a", who: "ann" });
    expect(await app.send("2", "close", { build: "a", who: "bob" })).toEqual({
      ok: { build: "a" },
    });
    expect(await app.send("3", "result", { build: "a", outcome: "passed" })).toEqual({
      failed: { tag: "Closed" },
    });
    expect((await app.events()).map(({ tag }) => tag)).toEqual(["asked", "closed"]);
  });

  it("refuses a question or an input it does not know", async () => {
    const app = await open(folder());
    expect(await app.read("nothing")).toHaveProperty("failed");
    expect(await app.send("1", "nothing", {})).toHaveProperty("failed");
  });
});
