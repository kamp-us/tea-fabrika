/** The author's own checks. They reach the application only through `open`. */
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, expect, it } from "vitest";

import type { App } from "../../../port.ts";
import { open } from "../open.ts";

const apps: Array<App> = [];
const fresh = async () => {
  const app = await open(mkdtempSync(join(tmpdir(), "inbox-rival-")));
  apps.push(app);
  return app;
};
afterEach(async () => {
  for (const app of apps.splice(0)) await app.close();
});
let n = 0;
const send = (app: App, input: string, payload: unknown) => app.send(`m${n++}`, input, payload);

it("ask, result, take, snooze and close walk a build through its states", async () => {
  const app = await fresh();
  expect(await send(app, "ask", { build: "web-41", who: "ann" })).toEqual({
    ok: { build: "web-41" },
  });
  expect(await send(app, "ask", { build: "web-41", who: "bob" })).toEqual({
    failed: { tag: "Known", data: { state: "waiting" } },
  });
  expect(await app.read("waiting")).toEqual({ ok: ["web-41"] });
  expect(await send(app, "take", { build: "web-41", who: "bob" })).toEqual({
    failed: { tag: "Waiting" },
  });
  expect(await send(app, "result", { build: "nope", outcome: "passed" })).toEqual({
    failed: { tag: "Unknown", data: { build: "nope" } },
  });
  expect(await send(app, "result", { build: "web-41", outcome: "passed" })).toEqual({
    ok: { build: "web-41", outcome: "passed" },
  });
  expect(await send(app, "result", { build: "web-41", outcome: "passed" })).toEqual({
    ok: { build: "web-41", outcome: "passed" },
  });
  expect(await send(app, "result", { build: "web-41", outcome: "failed" })).toEqual({
    failed: { tag: "Settled", data: { outcome: "passed" } },
  });
  expect(await app.read("inbox", { now: 0 })).toEqual({
    ok: [{ build: "web-41", outcome: "passed" }],
  });
  expect(await send(app, "snooze", { build: "web-41", who: "cat", until: 1.5 })).toEqual({
    failed: { tag: "BadTime", data: { until: 1.5 } },
  });
  expect(await send(app, "snooze", { build: "web-41", who: "cat", until: 10 })).toEqual({
    ok: { build: "web-41", until: 10 },
  });
  expect(await app.read("inbox", { now: 9 })).toEqual({ ok: [] });
  expect(await app.read("inbox", { now: 10 })).toEqual({
    ok: [{ build: "web-41", outcome: "passed" }],
  });
  expect(await send(app, "take", { build: "web-41", who: "bob" })).toEqual({
    ok: { build: "web-41", who: "bob" },
  });
  expect(await send(app, "take", { build: "web-41", who: "ann" })).toEqual({
    failed: { tag: "Taken", data: { by: "bob" } },
  });
  expect(await send(app, "snooze", { build: "web-41", who: "ann", until: 3 })).toEqual({
    failed: { tag: "NotYours", data: { by: "bob" } },
  });
  expect(await app.read("mine", { who: "bob", now: 10 })).toEqual({
    ok: [{ build: "web-41", outcome: "passed" }],
  });
  expect(await send(app, "close", { build: "web-41", who: "ann" })).toEqual({
    failed: { tag: "NotYours", data: { by: "bob" } },
  });
  expect(await send(app, "close", { build: "web-41", who: "bob" })).toEqual({
    ok: { build: "web-41" },
  });
  expect(await send(app, "close", { build: "web-41", who: "ann" })).toEqual({
    ok: { build: "web-41" },
  });
  expect(await app.read("build", { build: "web-41" })).toEqual({
    ok: { build: "web-41", who: "ann", state: "closed", outcome: "passed", by: "bob", until: null },
  });
  expect(await app.read("build", { build: "nope" })).toEqual({ ok: null });
  expect(await app.events()).toEqual([
    { tag: "asked", data: { build: "web-41", who: "ann" } },
    { tag: "finished", data: { build: "web-41", outcome: "passed" } },
    { tag: "snoozed", data: { build: "web-41", until: 10 } },
    { tag: "taken", data: { build: "web-41", who: "bob" } },
    { tag: "closed", data: { build: "web-41", by: "bob" } },
  ]);
});

it("the same message id gives the first reply, also after a reopen, and everything survives", async () => {
  const app = await fresh();
  expect(await app.send("a", "ask", { build: "b1", who: "ann" })).toEqual({ ok: { build: "b1" } });
  expect(await app.send("x", "take", { build: "b1", who: "ann" })).toEqual({
    failed: { tag: "Waiting" },
  });
  await app.reopen();
  expect(await app.send("a", "ask", { build: "b1", who: "ann" })).toEqual({ ok: { build: "b1" } });
  expect(await app.send("r", "result", { build: "b1", outcome: "failed" })).toEqual({
    ok: { build: "b1", outcome: "failed" },
  });
  expect(await app.send("x", "take", { build: "b1", who: "ann" })).toEqual({
    failed: { tag: "Waiting" },
  });
  await app.reopen();
  expect(await app.read("inbox", { now: 0 })).toEqual({ ok: [{ build: "b1", outcome: "failed" }] });
  expect((await app.events()).map(({ tag }) => tag)).toEqual(["asked", "finished"]);
});

it("a close before the result leaves the build closed with no finished", async () => {
  const app = await fresh();
  await send(app, "ask", { build: "b1", who: "ann" });
  expect(await send(app, "close", { build: "b1", who: "bob" })).toEqual({ ok: { build: "b1" } });
  expect(await send(app, "result", { build: "b1", outcome: "passed" })).toEqual({
    failed: { tag: "Closed" },
  });
  expect((await app.events()).map(({ tag }) => tag)).toEqual(["asked", "closed"]);
  expect(await app.read("waiting")).toEqual({ ok: [] });
  expect(await app.read("nope")).toMatchObject({ failed: { tag: "UnknownQuestion" } });
});

it("two takes at once: one ok, one Taken. Odd names and bad payloads do not break the program", async () => {
  const app = await fresh();
  await send(app, "ask", { build: "__proto__", who: "ann" });
  await send(app, "ask", { build: "toString", who: "ann" });
  await send(app, "result", { build: "__proto__", outcome: "passed" });
  const both = await Promise.all([
    send(app, "take", { build: "__proto__", who: "ann" }),
    send(app, "take", { build: "__proto__", who: "bob" }),
  ]);
  expect(both.filter((reply) => "ok" in reply)).toHaveLength(1);
  expect(both.filter((reply) => "failed" in reply && reply.failed.tag === "Taken")).toHaveLength(1);
  await app.reopen();
  expect(await app.read("waiting")).toEqual({ ok: ["toString"] });
  expect(await app.read("build", { build: "constructor" })).toEqual({ ok: null });
  const bad = await send(app, "ask", { build: 7 });
  expect("failed" in bad).toBe(true);
  expect(await send(app, "nope", {})).toMatchObject({ failed: { tag: "UnknownInput" } });
  expect(await app.read("inbox", {})).toMatchObject({ failed: { tag: "BadArgument" } });
  expect(await send(app, "snooze", { build: "__proto__", who: "x", until: -1 })).toMatchObject({
    failed: { tag: "NotYours" },
  });
});
