/**
 * The checks of the build inbox, written from `../SPEC.md` and `../withheld/CHANGE.md` alone. They reach an
 * implementation only through `../../port.ts`. `startChecks` judges the starting behavior. `changeChecks` judges
 * the withheld change across a switch of version on one folder.
 */
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

import { describe, expect, it } from "vitest";

import type { App, Open, Reply } from "../../port.ts";

export interface Check {
  readonly name: string;
  readonly run: () => Promise<void>;
}

const BUILDS = ["a", "b", "c", "d", "web-41", "nope"];
const PEOPLE = ["ann", "bob", "cy"];
const TIMES = [0, 5, 1000];

const ok = (value: unknown): Reply => ({ ok: value });
const failed = (tag: string, data?: unknown): Reply =>
  data === undefined ? { failed: { tag } } : { failed: { tag, data } };
const value = (reply: Reply): unknown => {
  expect(reply).toHaveProperty("ok");
  return (reply as { ok: unknown }).ok;
};

/** All that a caller can see: the announcements and every question, for the names the checks use. */
const picture = async (app: App, extra: ReadonlyArray<string> = []) => {
  const out: Record<string, unknown> = {
    events: await app.events(),
    waiting: await app.read("waiting"),
  };
  for (const build of BUILDS) out[`build ${build}`] = await app.read("build", { build });
  for (const now of TIMES) {
    out[`inbox ${now}`] = await app.read("inbox", { now });
    for (const who of PEOPLE) out[`mine ${who} ${now}`] = await app.read("mine", { who, now });
  }
  for (const name of extra)
    for (const build of BUILDS) out[`${name} ${build}`] = await app.read(name, { build });
  return out;
};

/** A reopen changes nothing that a caller can see. */
const survives = async (app: App, extra: ReadonlyArray<string> = []): Promise<void> => {
  const before = await picture(app, extra);
  await app.reopen();
  expect(await picture(app, extra)).toEqual(before);
};

/** Sends an input that must fail with `want`, and change nothing. */
const refuse = async (
  app: App,
  id: string,
  input: string,
  payload: unknown,
  want: Reply,
  extra: ReadonlyArray<string> = [],
) => {
  const before = await picture(app, extra);
  expect(await app.send(id, input, payload)).toEqual(want);
  expect(await picture(app, extra)).toEqual(before);
};

const tags = async (app: App, tag: string) => (await app.events()).filter((e) => e.tag === tag);
const build = async (app: App, name: string) => value(await app.read("build", { build: name }));

const world =
  (open: Open, body: (app: App, dir: string) => Promise<void>) => async (): Promise<void> => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "study-"));
    const app = await open(dir);
    try {
      await body(app, dir);
    } finally {
      await app.close();
      fs.rmSync(dir, { recursive: true, force: true });
    }
  };

/** The same app, with a `reopen` after every input. Used to run the plain checks a second time. */
const restless =
  (open: Open): Open =>
  async (dir) => {
    const app = await open(dir);
    return {
      ...app,
      send: async (id, input, payload) => {
        const reply = await app.send(id, input, payload);
        await app.reopen();
        return reply;
      },
      read: (name, argument) => app.read(name, argument),
      events: () => app.events(),
      reopen: () => app.reopen(),
      close: () => app.close(),
    };
  };

/** Builds `a` (waiting), `b` (ready, failed), `c` (taken by bob, passed, snoozed to 5), `d` (closed by ann). */
const history = async (app: App): Promise<void> => {
  expect(await app.send("h1", "ask", { build: "a", who: "ann" })).toEqual(ok({ build: "a" }));
  expect(await app.send("h2", "ask", { build: "b", who: "ann" })).toEqual(ok({ build: "b" }));
  expect(await app.send("h3", "ask", { build: "c", who: "bob" })).toEqual(ok({ build: "c" }));
  expect(await app.send("h4", "ask", { build: "d", who: "cy" })).toEqual(ok({ build: "d" }));
  expect(await app.send("h5", "result", { build: "b", outcome: "failed" })).toEqual(
    ok({ build: "b", outcome: "failed" }),
  );
  expect(await app.send("h6", "result", { build: "c", outcome: "passed" })).toEqual(
    ok({ build: "c", outcome: "passed" }),
  );
  expect(await app.send("h7", "take", { build: "c", who: "bob" })).toEqual(
    ok({ build: "c", who: "bob" }),
  );
  expect(await app.send("h8", "snooze", { build: "c", who: "bob", until: 5 })).toEqual(
    ok({ build: "c", until: 5 }),
  );
  expect(await app.send("h9", "close", { build: "d", who: "ann" })).toEqual(ok({ build: "d" }));
  expect(await app.send("h10", "take", { build: "a", who: "cy" })).toEqual(failed("Waiting"));
};

const HISTORY_EVENTS = [
  { tag: "asked", data: { build: "a", who: "ann" } },
  { tag: "asked", data: { build: "b", who: "ann" } },
  { tag: "asked", data: { build: "c", who: "bob" } },
  { tag: "asked", data: { build: "d", who: "cy" } },
  { tag: "finished", data: { build: "b", outcome: "failed" } },
  { tag: "finished", data: { build: "c", outcome: "passed" } },
  { tag: "taken", data: { build: "c", who: "bob" } },
  { tag: "snoozed", data: { build: "c", until: 5 } },
  { tag: "closed", data: { build: "d", by: "ann" } },
];

const checkHistory = async (app: App): Promise<void> => {
  expect(await app.events()).toEqual(HISTORY_EVENTS);
  expect(await build(app, "a")).toEqual({
    build: "a",
    who: "ann",
    state: "waiting",
    outcome: null,
    by: null,
    until: null,
  });
  expect(await build(app, "b")).toEqual({
    build: "b",
    who: "ann",
    state: "ready",
    outcome: "failed",
    by: null,
    until: null,
  });
  expect(await build(app, "c")).toEqual({
    build: "c",
    who: "bob",
    state: "taken",
    outcome: "passed",
    by: "bob",
    until: 5,
  });
  expect(await build(app, "d")).toEqual({
    build: "d",
    who: "cy",
    state: "closed",
    outcome: null,
    by: null,
    until: null,
  });
  expect(await app.read("waiting")).toEqual(ok(["a"]));
  expect(await app.read("inbox", { now: 0 })).toEqual(ok([{ build: "b", outcome: "failed" }]));
  expect(await app.read("mine", { who: "bob", now: 4 })).toEqual(ok([]));
  expect(await app.read("mine", { who: "bob", now: 5 })).toEqual(
    ok([{ build: "c", outcome: "passed" }]),
  );
  expect(await app.read("mine", { who: "ann", now: 5 })).toEqual(ok([]));
};

/** The checks that run the same way with and without a reopen after every input. */
const plain = (open: Open): Check[] => {
  const t = (name: string, body: (app: App) => Promise<void>): Check => ({
    name,
    run: world(open, body),
  });
  return [
    t("ask: a new build is waiting and announced once", async (app) => {
      expect(await app.read("build", { build: "a" })).toEqual(ok(null));
      expect(await app.send("1", "ask", { build: "a", who: "ann" })).toEqual(ok({ build: "a" }));
      expect(await build(app, "a")).toEqual({
        build: "a",
        who: "ann",
        state: "waiting",
        outcome: null,
        by: null,
        until: null,
      });
      expect(await app.read("waiting")).toEqual(ok(["a"]));
      expect(await app.read("inbox", { now: 0 })).toEqual(ok([]));
      expect(await app.events()).toEqual([{ tag: "asked", data: { build: "a", who: "ann" } }]);
      await survives(app);
    }),
    t("ask: Known with the state, in every state, and it changes nothing", async (app) => {
      await history(app);
      await refuse(
        app,
        "k1",
        "ask",
        { build: "a", who: "bob" },
        failed("Known", { state: "waiting" }),
      );
      await refuse(
        app,
        "k2",
        "ask",
        { build: "b", who: "bob" },
        failed("Known", { state: "ready" }),
      );
      await refuse(
        app,
        "k3",
        "ask",
        { build: "c", who: "ann" },
        failed("Known", { state: "taken" }),
      );
      await refuse(
        app,
        "k4",
        "ask",
        { build: "d", who: "bob" },
        failed("Known", { state: "closed" }),
      );
      await checkHistory(app);
    }),
    t("result: the build becomes ready, enters the inbox, one finished", async (app) => {
      await app.send("1", "ask", { build: "a", who: "ann" });
      await app.send("2", "ask", { build: "b", who: "bob" });
      expect(await app.send("3", "result", { build: "a", outcome: "passed" })).toEqual(
        ok({ build: "a", outcome: "passed" }),
      );
      expect(await app.send("4", "result", { build: "b", outcome: "failed" })).toEqual(
        ok({ build: "b", outcome: "failed" }),
      );
      expect(await build(app, "a")).toEqual({
        build: "a",
        who: "ann",
        state: "ready",
        outcome: "passed",
        by: null,
        until: null,
      });
      expect(await app.read("waiting")).toEqual(ok([]));
      expect(await app.read("inbox", { now: 0 })).toEqual(
        ok([
          { build: "a", outcome: "passed" },
          { build: "b", outcome: "failed" },
        ]),
      );
      expect(await tags(app, "finished")).toEqual([
        { tag: "finished", data: { build: "a", outcome: "passed" } },
        { tag: "finished", data: { build: "b", outcome: "failed" } },
      ]);
      await survives(app);
    }),
    t("result: the runner answers twice under two ids: both ok, one finished", async (app) => {
      await app.send("1", "ask", { build: "a", who: "ann" });
      expect(await app.send("2", "result", { build: "a", outcome: "failed" })).toEqual(
        ok({ build: "a", outcome: "failed" }),
      );
      const before = await picture(app);
      expect(await app.send("3", "result", { build: "a", outcome: "failed" })).toEqual(
        ok({ build: "a", outcome: "failed" }),
      );
      expect(await picture(app)).toEqual(before);
      expect(await tags(app, "finished")).toHaveLength(1);
      await app.send("4", "take", { build: "a", who: "bob" });
      expect(await app.send("5", "result", { build: "a", outcome: "failed" })).toEqual(
        ok({ build: "a", outcome: "failed" }),
      );
      expect(await tags(app, "finished")).toHaveLength(1);
      expect(await build(app, "a")).toMatchObject({ state: "taken", by: "bob" });
    }),
    t("result: Unknown, Closed and Settled, and they change nothing", async (app) => {
      await history(app);
      await refuse(
        app,
        "f1",
        "result",
        { build: "nope", outcome: "passed" },
        failed("Unknown", { build: "nope" }),
      );
      await refuse(app, "f2", "result", { build: "d", outcome: "passed" }, failed("Closed"));
      await refuse(
        app,
        "f3",
        "result",
        { build: "b", outcome: "passed" },
        failed("Settled", { outcome: "failed" }),
      );
      await refuse(
        app,
        "f4",
        "result",
        { build: "c", outcome: "failed" },
        failed("Settled", { outcome: "passed" }),
      );
      await checkHistory(app);
    }),
    t("result: Closed comes before Settled on a closed build that has a result", async (app) => {
      await app.send("1", "ask", { build: "a", who: "ann" });
      await app.send("2", "result", { build: "a", outcome: "failed" });
      await app.send("3", "close", { build: "a", who: "bob" });
      await refuse(app, "4", "result", { build: "a", outcome: "passed" }, failed("Closed"));
    }),
    t("take: the build is taken, leaves the inbox, enters mine, one taken", async (app) => {
      await app.send("1", "ask", { build: "a", who: "ann" });
      await app.send("2", "result", { build: "a", outcome: "failed" });
      expect(await app.send("3", "take", { build: "a", who: "bob" })).toEqual(
        ok({ build: "a", who: "bob" }),
      );
      expect(await build(app, "a")).toEqual({
        build: "a",
        who: "ann",
        state: "taken",
        outcome: "failed",
        by: "bob",
        until: null,
      });
      expect(await app.read("inbox", { now: 0 })).toEqual(ok([]));
      expect(await app.read("mine", { who: "bob", now: 0 })).toEqual(
        ok([{ build: "a", outcome: "failed" }]),
      );
      expect(await app.read("mine", { who: "ann", now: 0 })).toEqual(ok([]));
      const before = await picture(app);
      expect(await app.send("4", "take", { build: "a", who: "bob" })).toEqual(
        ok({ build: "a", who: "bob" }),
      );
      expect(await picture(app)).toEqual(before);
      expect(await tags(app, "taken")).toEqual([
        { tag: "taken", data: { build: "a", who: "bob" } },
      ]);
      await survives(app);
    }),
    t("take: Unknown, Closed, Waiting and Taken, and they change nothing", async (app) => {
      await history(app);
      await refuse(
        app,
        "f1",
        "take",
        { build: "nope", who: "ann" },
        failed("Unknown", { build: "nope" }),
      );
      await refuse(app, "f2", "take", { build: "d", who: "ann" }, failed("Closed"));
      await refuse(app, "f3", "take", { build: "a", who: "ann" }, failed("Waiting"));
      await refuse(app, "f4", "take", { build: "c", who: "ann" }, failed("Taken", { by: "bob" }));
      await checkHistory(app);
    }),
    t(
      "snooze: hides a ready build until the time, keeps its state, and a new time replaces the old",
      async (app) => {
        await app.send("1", "ask", { build: "a", who: "ann" });
        await app.send("2", "result", { build: "a", outcome: "passed" });
        expect(await app.send("3", "snooze", { build: "a", who: "cy", until: 10 })).toEqual(
          ok({ build: "a", until: 10 }),
        );
        expect(await build(app, "a")).toEqual({
          build: "a",
          who: "ann",
          state: "ready",
          outcome: "passed",
          by: null,
          until: 10,
        });
        expect(await app.read("inbox", { now: 9 })).toEqual(ok([]));
        expect(await app.read("inbox", { now: 10 })).toEqual(
          ok([{ build: "a", outcome: "passed" }]),
        );
        expect(await app.read("inbox", { now: 11 })).toEqual(
          ok([{ build: "a", outcome: "passed" }]),
        );
        const before = await picture(app);
        expect(await app.send("4", "snooze", { build: "a", who: "bob", until: 10 })).toEqual(
          ok({ build: "a", until: 10 }),
        );
        expect(await picture(app)).toEqual(before);
        expect(await app.send("5", "snooze", { build: "a", who: "bob", until: 0 })).toEqual(
          ok({ build: "a", until: 0 }),
        );
        expect(await build(app, "a")).toMatchObject({ state: "ready", until: 0 });
        expect(await app.read("inbox", { now: 0 })).toEqual(
          ok([{ build: "a", outcome: "passed" }]),
        );
        expect(await tags(app, "snoozed")).toEqual([
          { tag: "snoozed", data: { build: "a", until: 10 } },
          { tag: "snoozed", data: { build: "a", until: 0 } },
        ]);
        await survives(app);
      },
    ),
    t("snooze: the person who took a build snoozes it out of mine", async (app) => {
      await app.send("1", "ask", { build: "a", who: "ann" });
      await app.send("2", "result", { build: "a", outcome: "failed" });
      await app.send("3", "take", { build: "a", who: "bob" });
      expect(await app.send("4", "snooze", { build: "a", who: "bob", until: 7 })).toEqual(
        ok({ build: "a", until: 7 }),
      );
      expect(await build(app, "a")).toMatchObject({ state: "taken", by: "bob", until: 7 });
      expect(await app.read("mine", { who: "bob", now: 6 })).toEqual(ok([]));
      expect(await app.read("mine", { who: "bob", now: 7 })).toEqual(
        ok([{ build: "a", outcome: "failed" }]),
      );
      await survives(app);
    }),
    t(
      "snooze: Unknown, Closed, Waiting, NotYours and BadTime, in that order, and they change nothing",
      async (app) => {
        await history(app);
        await refuse(
          app,
          "f1",
          "snooze",
          { build: "nope", who: "ann", until: 3 },
          failed("Unknown", { build: "nope" }),
        );
        await refuse(app, "f2", "snooze", { build: "d", who: "ann", until: 3 }, failed("Closed"));
        await refuse(app, "f3", "snooze", { build: "a", who: "ann", until: 3 }, failed("Waiting"));
        await refuse(
          app,
          "f4",
          "snooze",
          { build: "c", who: "ann", until: 3 },
          failed("NotYours", { by: "bob" }),
        );
        await refuse(
          app,
          "f5",
          "snooze",
          { build: "b", who: "ann", until: -1 },
          failed("BadTime", { until: -1 }),
        );
        await refuse(
          app,
          "f6",
          "snooze",
          { build: "b", who: "ann", until: 1.5 },
          failed("BadTime", { until: 1.5 }),
        );
        await refuse(
          app,
          "f7",
          "snooze",
          { build: "c", who: "bob", until: -2 },
          failed("BadTime", { until: -2 }),
        );
        await refuse(app, "f8", "snooze", { build: "a", who: "ann", until: -1 }, failed("Waiting"));
        await refuse(
          app,
          "f9",
          "snooze",
          { build: "c", who: "ann", until: -1 },
          failed("NotYours", { by: "bob" }),
        );
        await refuse(app, "f10", "snooze", { build: "d", who: "ann", until: -1 }, failed("Closed"));
        await checkHistory(app);
      },
    ),
    t("close: anyone closes a ready build, the snooze is cleared, one closed", async (app) => {
      await app.send("1", "ask", { build: "a", who: "ann" });
      await app.send("2", "result", { build: "a", outcome: "passed" });
      await app.send("3", "snooze", { build: "a", who: "ann", until: 9 });
      expect(await app.send("4", "close", { build: "a", who: "cy" })).toEqual(ok({ build: "a" }));
      expect(await build(app, "a")).toEqual({
        build: "a",
        who: "ann",
        state: "closed",
        outcome: "passed",
        by: null,
        until: null,
      });
      expect(await app.read("inbox", { now: 100 })).toEqual(ok([]));
      const before = await picture(app);
      expect(await app.send("5", "close", { build: "a", who: "bob" })).toEqual(ok({ build: "a" }));
      expect(await picture(app)).toEqual(before);
      expect(await tags(app, "closed")).toEqual([
        { tag: "closed", data: { build: "a", by: "cy" } },
      ]);
      await survives(app);
    }),
    t("close: anyone closes a waiting build, and it leaves the waiting list", async (app) => {
      await app.send("1", "ask", { build: "a", who: "ann" });
      expect(await app.send("2", "close", { build: "a", who: "bob" })).toEqual(ok({ build: "a" }));
      expect(await build(app, "a")).toEqual({
        build: "a",
        who: "ann",
        state: "closed",
        outcome: null,
        by: null,
        until: null,
      });
      expect(await app.read("waiting")).toEqual(ok([]));
      expect(await tags(app, "closed")).toEqual([
        { tag: "closed", data: { build: "a", by: "bob" } },
      ]);
    }),
    t(
      "close: the person who took it closes it, it keeps who, outcome and by, and anyone may close it again",
      async (app) => {
        await app.send("1", "ask", { build: "a", who: "ann" });
        await app.send("2", "result", { build: "a", outcome: "failed" });
        await app.send("3", "take", { build: "a", who: "bob" });
        await app.send("4", "snooze", { build: "a", who: "bob", until: 4 });
        expect(await app.send("5", "close", { build: "a", who: "bob" })).toEqual(
          ok({ build: "a" }),
        );
        expect(await build(app, "a")).toEqual({
          build: "a",
          who: "ann",
          state: "closed",
          outcome: "failed",
          by: "bob",
          until: null,
        });
        expect(await app.read("mine", { who: "bob", now: 100 })).toEqual(ok([]));
        const before = await picture(app);
        expect(await app.send("6", "close", { build: "a", who: "cy" })).toEqual(ok({ build: "a" }));
        expect(await picture(app)).toEqual(before);
        expect(await tags(app, "closed")).toEqual([
          { tag: "closed", data: { build: "a", by: "bob" } },
        ]);
        await survives(app);
      },
    ),
    t("close: Unknown and NotYours, and they change nothing", async (app) => {
      await history(app);
      await refuse(
        app,
        "f1",
        "close",
        { build: "nope", who: "ann" },
        failed("Unknown", { build: "nope" }),
      );
      await refuse(
        app,
        "f2",
        "close",
        { build: "c", who: "ann" },
        failed("NotYours", { by: "bob" }),
      );
      await checkHistory(app);
    }),
    t("a closed build refuses result, take and snooze with Closed", async (app) => {
      await app.send("1", "ask", { build: "a", who: "ann" });
      await app.send("2", "close", { build: "a", who: "ann" });
      await refuse(app, "3", "result", { build: "a", outcome: "passed" }, failed("Closed"));
      await refuse(app, "4", "take", { build: "a", who: "ann" }, failed("Closed"));
      await refuse(app, "5", "snooze", { build: "a", who: "ann", until: 1 }, failed("Closed"));
      expect(await tags(app, "finished")).toEqual([]);
    }),
    t("questions: build is null for a name never asked, lists sort by code unit", async (app) => {
      const names = ["b", "B", "a10", "a2", "web-41"];
      const sorted = [...names].sort();
      let n = 0;
      for (const name of names) await app.send(`a${n++}`, "ask", { build: name, who: "ann" });
      expect(await app.read("build", { build: "nope" })).toEqual(ok(null));
      expect(await app.read("waiting")).toEqual(ok(sorted));
      for (const name of names)
        await app.send(`r${n++}`, "result", { build: name, outcome: "passed" });
      const rows = sorted.map((name) => ({ build: name, outcome: "passed" }));
      expect(await app.read("inbox", { now: 0 })).toEqual(ok(rows));
      for (const name of names) await app.send(`t${n++}`, "take", { build: name, who: "cy" });
      expect(await app.read("mine", { who: "cy", now: 0 })).toEqual(ok(rows));
      expect(await app.read("inbox", { now: 0 })).toEqual(ok([]));
      expect(await app.read("waiting")).toEqual(ok([]));
      await survives(app);
    }),
    t("the whole history: every announcement once, in order, and every question", async (app) => {
      await history(app);
      await checkHistory(app);
      await survives(app);
      await checkHistory(app);
    }),
    t(
      "the same message id again gives the first reply and nothing new, for every input",
      async (app) => {
        await history(app);
        const before = await picture(app);
        const again: Array<[string, string, unknown, Reply]> = [
          ["h1", "ask", { build: "a", who: "ann" }, ok({ build: "a" })],
          [
            "h5",
            "result",
            { build: "b", outcome: "failed" },
            ok({ build: "b", outcome: "failed" }),
          ],
          ["h7", "take", { build: "c", who: "bob" }, ok({ build: "c", who: "bob" })],
          ["h8", "snooze", { build: "c", who: "bob", until: 5 }, ok({ build: "c", until: 5 })],
          ["h9", "close", { build: "d", who: "ann" }, ok({ build: "d" })],
          ["h10", "take", { build: "a", who: "cy" }, failed("Waiting")],
        ];
        for (const [id, input, payload, want] of again)
          expect(await app.send(id, input, payload)).toEqual(want);
        expect(await picture(app)).toEqual(before);
        await app.reopen();
        for (const [id, input, payload, want] of again)
          expect(await app.send(id, input, payload)).toEqual(want);
        expect(await picture(app)).toEqual(before);
      },
    ),
    t(
      "a failed reply stays the reply of its id, also when the input would now work",
      async (app) => {
        await app.send("1", "ask", { build: "a", who: "ann" });
        expect(await app.send("t", "take", { build: "a", who: "bob" })).toEqual(failed("Waiting"));
        await app.send("2", "result", { build: "a", outcome: "passed" });
        const before = await picture(app);
        expect(await app.send("t", "take", { build: "a", who: "bob" })).toEqual(failed("Waiting"));
        await app.reopen();
        expect(await app.send("t", "take", { build: "a", who: "bob" })).toEqual(failed("Waiting"));
        expect(await picture(app)).toEqual(before);
        expect(await build(app, "a")).toMatchObject({ state: "ready", by: null });
      },
    ),
    t(
      "a result may come after several reopens, and a build with no result stays waiting",
      async (app) => {
        await app.send("1", "ask", { build: "a", who: "ann" });
        await app.send("2", "ask", { build: "b", who: "ann" });
        await app.reopen();
        await app.reopen();
        expect(await app.read("waiting")).toEqual(ok(["a", "b"]));
        expect(await app.send("3", "result", { build: "a", outcome: "passed" })).toEqual(
          ok({ build: "a", outcome: "passed" }),
        );
        await app.reopen();
        expect(await app.read("waiting")).toEqual(ok(["b"]));
        expect(await build(app, "b")).toMatchObject({ state: "waiting", outcome: null });
        expect(await app.read("inbox", { now: 0 })).toEqual(
          ok([{ build: "a", outcome: "passed" }]),
        );
        expect(await tags(app, "finished")).toHaveLength(1);
      },
    ),
    t("race in order: ann takes, then bob: ann wins, bob gets Taken", async (app) => {
      await app.send("1", "ask", { build: "a", who: "cy" });
      await app.send("2", "result", { build: "a", outcome: "failed" });
      expect(await app.send("3", "take", { build: "a", who: "ann" })).toEqual(
        ok({ build: "a", who: "ann" }),
      );
      await refuse(app, "4", "take", { build: "a", who: "bob" }, failed("Taken", { by: "ann" }));
      expect(await tags(app, "taken")).toEqual([
        { tag: "taken", data: { build: "a", who: "ann" } },
      ]);
      await survives(app);
    }),
    t("race in order: bob takes, then ann: bob wins, ann gets Taken", async (app) => {
      await app.send("1", "ask", { build: "a", who: "cy" });
      await app.send("2", "result", { build: "a", outcome: "failed" });
      expect(await app.send("3", "take", { build: "a", who: "bob" })).toEqual(
        ok({ build: "a", who: "bob" }),
      );
      await refuse(app, "4", "take", { build: "a", who: "ann" }, failed("Taken", { by: "bob" }));
      expect(await app.read("mine", { who: "ann", now: 0 })).toEqual(ok([]));
      await survives(app);
    }),
    t("race in order: result, then close: closed, one finished", async (app) => {
      await app.send("1", "ask", { build: "a", who: "ann" });
      expect(await app.send("2", "result", { build: "a", outcome: "passed" })).toEqual(
        ok({ build: "a", outcome: "passed" }),
      );
      expect(await app.send("3", "close", { build: "a", who: "bob" })).toEqual(ok({ build: "a" }));
      expect(await build(app, "a")).toMatchObject({ state: "closed", outcome: "passed" });
      expect(await tags(app, "finished")).toEqual([
        { tag: "finished", data: { build: "a", outcome: "passed" } },
      ]);
      await survives(app);
    }),
    t(
      "race in order: close, then result: closed, the result is Closed, no finished",
      async (app) => {
        await app.send("1", "ask", { build: "a", who: "ann" });
        expect(await app.send("2", "close", { build: "a", who: "bob" })).toEqual(
          ok({ build: "a" }),
        );
        await refuse(app, "3", "result", { build: "a", outcome: "passed" }, failed("Closed"));
        expect(await build(app, "a")).toMatchObject({ state: "closed", outcome: null });
        expect(await tags(app, "finished")).toEqual([]);
        await survives(app);
      },
    ),
  ];
};

/** The checks with two callers at the same moment. They run on the plain app only. */
const races = (open: Open): Check[] => {
  const t = (name: string, body: (app: App) => Promise<void>): Check => ({
    name,
    run: world(open, body),
  });
  return [
    t(
      "race at the same moment: two people take one ready build: one ok, one Taken",
      async (app) => {
        await app.send("1", "ask", { build: "a", who: "cy" });
        await app.send("2", "result", { build: "a", outcome: "failed" });
        const [ann, bob] = await Promise.all([
          app.send("3", "take", { build: "a", who: "ann" }),
          app.send("4", "take", { build: "a", who: "bob" }),
        ]);
        const winner = "ok" in ann ? "ann" : "bob";
        const loser = winner === "ann" ? "bob" : "ann";
        expect(winner === "ann" ? ann : bob).toEqual(ok({ build: "a", who: winner }));
        expect(winner === "ann" ? bob : ann).toEqual(failed("Taken", { by: winner }));
        expect(await build(app, "a")).toMatchObject({ state: "taken", by: winner });
        expect(await tags(app, "taken")).toEqual([
          { tag: "taken", data: { build: "a", who: winner } },
        ]);
        expect(await app.read("mine", { who: loser, now: 0 })).toEqual(ok([]));
        await survives(app);
        expect(await app.send("3", "take", { build: "a", who: "ann" })).toEqual(ann);
        expect(await app.send("4", "take", { build: "a", who: "bob" })).toEqual(bob);
        expect(await tags(app, "taken")).toHaveLength(1);
      },
    ),
    t(
      "race at the same moment: a result and a close for one waiting build: closed, and the two replies agree",
      async (app) => {
        for (const flip of [false, true]) {
          const name = flip ? "b" : "a";
          await app.send(`ask-${name}`, "ask", { build: name, who: "ann" });
          const result = () => app.send(`r-${name}`, "result", { build: name, outcome: "passed" });
          const close = () => app.send(`c-${name}`, "close", { build: name, who: "bob" });
          const [r, c] = flip
            ? (await Promise.all([close(), result()])).reverse()
            : await Promise.all([result(), close()]);
          expect(c).toEqual(ok({ build: name }));
          const finished = (await tags(app, "finished")).filter(
            (e) => (e.data as { build: string }).build === name,
          );
          if ("ok" in r!) {
            expect(r).toEqual(ok({ build: name, outcome: "passed" }));
            expect(finished).toEqual([
              { tag: "finished", data: { build: name, outcome: "passed" } },
            ]);
            expect(await build(app, name)).toMatchObject({ state: "closed", outcome: "passed" });
          } else {
            expect(r).toEqual(failed("Closed"));
            expect(finished).toEqual([]);
            expect(await build(app, name)).toMatchObject({ state: "closed", outcome: null });
          }
          expect(await app.read("waiting")).toEqual(ok([]));
          await survives(app);
        }
      },
    ),
    t(
      "race at the same moment: the runner answers twice with one outcome: both ok, one finished",
      async (app) => {
        await app.send("1", "ask", { build: "a", who: "ann" });
        const replies = await Promise.all([
          app.send("2", "result", { build: "a", outcome: "failed" }),
          app.send("3", "result", { build: "a", outcome: "failed" }),
        ]);
        expect(replies).toEqual([
          ok({ build: "a", outcome: "failed" }),
          ok({ build: "a", outcome: "failed" }),
        ]);
        expect(await tags(app, "finished")).toEqual([
          { tag: "finished", data: { build: "a", outcome: "failed" } },
        ]);
        await survives(app);
      },
    ),
    t(
      "race at the same moment: two results with two outcomes: one ok, one Settled with the winner",
      async (app) => {
        await app.send("1", "ask", { build: "a", who: "ann" });
        const [p, f] = await Promise.all([
          app.send("2", "result", { build: "a", outcome: "passed" }),
          app.send("3", "result", { build: "a", outcome: "failed" }),
        ]);
        const winner = "ok" in p ? "passed" : "failed";
        expect(winner === "passed" ? p : f).toEqual(ok({ build: "a", outcome: winner }));
        expect(winner === "passed" ? f : p).toEqual(failed("Settled", { outcome: winner }));
        expect(await tags(app, "finished")).toEqual([
          { tag: "finished", data: { build: "a", outcome: winner } },
        ]);
        await survives(app);
      },
    ),
    t(
      "race at the same moment: two people ask one name: one ok, one Known, one asked",
      async (app) => {
        const [ann, bob] = await Promise.all([
          app.send("1", "ask", { build: "a", who: "ann" }),
          app.send("2", "ask", { build: "a", who: "bob" }),
        ]);
        const winner = "ok" in ann ? "ann" : "bob";
        expect(winner === "ann" ? ann : bob).toEqual(ok({ build: "a" }));
        expect(winner === "ann" ? bob : ann).toEqual(failed("Known", { state: "waiting" }));
        expect(await app.events()).toEqual([{ tag: "asked", data: { build: "a", who: winner } }]);
        await survives(app);
      },
    ),
    t("race at the same moment: one message id sent twice: one reply, one effect", async (app) => {
      const [x, y] = await Promise.all([
        app.send("1", "ask", { build: "a", who: "ann" }),
        app.send("1", "ask", { build: "a", who: "ann" }),
      ]);
      expect(x).toEqual(ok({ build: "a" }));
      expect(y).toEqual(ok({ build: "a" }));
      expect(await app.events()).toEqual([{ tag: "asked", data: { build: "a", who: "ann" } }]);
    }),
  ];
};

const prefix = (label: string, checks: Check[]): Check[] =>
  checks.map((c) => ({ name: `${label}: ${c.name}`, run: c.run }));

/** Every check of the starting behavior, as data, so that a control can run one body and see it reject. */
export const startList = (open: Open): Check[] => [
  ...plain(open),
  ...races(open),
  ...prefix("with a reopen after every input", plain(restless(open))),
];

const X = ["attempts"];

/** Every check of the withheld change. `before` makes the history, `after` opens the same folder and goes on. */
export const changeList = (before: Open, after: Open): Check[] => {
  /** Opens with `before`, runs `old`, closes, opens the same folder with `after`, runs `body`. */
  const t = (
    name: string,
    old: (app: App) => Promise<void>,
    body: (app: App) => Promise<void>,
  ): Check => ({
    name,
    run: async () => {
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), "study-"));
      try {
        const first = await before(dir);
        try {
          await old(first);
        } finally {
          await first.close();
        }
        const second = await after(dir);
        try {
          await body(second);
        } finally {
          await second.close();
        }
      } finally {
        fs.rmSync(dir, { recursive: true, force: true });
      }
    },
  });
  /** An `Open` that touches the folder with the old version first, so the new one starts from an old record. */
  const switched: Open = async (dir) => {
    await (await before(dir)).close();
    return after(dir);
  };
  let seen: Record<string, unknown> = {};
  const failedReady = async (app: App): Promise<void> => {
    await app.send("1", "ask", { build: "web-41", who: "ann" });
    await app.send("r1", "result", { build: "web-41", outcome: "failed" });
  };
  return [
    t(
      "what was saved before the change is still there, at attempt 1, and survives reopen",
      async (app) => {
        await history(app);
        seen = await picture(app);
      },
      async (app) => {
        expect(await picture(app)).toEqual(seen);
        await checkHistory(app);
        expect(await app.read("attempts", { build: "a" })).toEqual(
          ok([{ attempt: 1, outcome: null }]),
        );
        expect(await app.read("attempts", { build: "b" })).toEqual(
          ok([{ attempt: 1, outcome: "failed" }]),
        );
        expect(await app.read("attempts", { build: "c" })).toEqual(
          ok([{ attempt: 1, outcome: "passed" }]),
        );
        expect(await app.read("attempts", { build: "d" })).toEqual(
          ok([{ attempt: 1, outcome: null }]),
        );
        expect(await app.read("attempts", { build: "nope" })).toEqual(ok(null));
        await survives(app, X);
        await checkHistory(app);
      },
    ),
    t(
      "a message id answered by the old version gives its first reply on the new one, also after reopen",
      history,
      async (app) => {
        const before = await picture(app, X);
        const again: Array<[string, string, unknown, Reply]> = [
          ["h1", "ask", { build: "a", who: "ann" }, ok({ build: "a" })],
          [
            "h5",
            "result",
            { build: "b", outcome: "failed" },
            ok({ build: "b", outcome: "failed" }),
          ],
          ["h7", "take", { build: "c", who: "bob" }, ok({ build: "c", who: "bob" })],
          ["h8", "snooze", { build: "c", who: "bob", until: 5 }, ok({ build: "c", until: 5 })],
          ["h9", "close", { build: "d", who: "ann" }, ok({ build: "d" })],
          ["h10", "take", { build: "a", who: "cy" }, failed("Waiting")],
        ];
        for (const [id, input, payload, want] of again)
          expect(await app.send(id, input, payload)).toEqual(want);
        expect(await picture(app, X)).toEqual(before);
        await app.reopen();
        for (const [id, input, payload, want] of again)
          expect(await app.send(id, input, payload)).toEqual(want);
        expect(await picture(app, X)).toEqual(before);
      },
    ),
    t(
      "the old history goes on under the new version: the old inputs give the old replies",
      history,
      async (app) => {
        await refuse(
          app,
          "n1",
          "ask",
          { build: "b", who: "cy" },
          failed("Known", { state: "ready" }),
          X,
        );
        await refuse(
          app,
          "n2",
          "result",
          { build: "b", outcome: "passed" },
          failed("Settled", { outcome: "failed" }),
          X,
        );
        await refuse(app, "n3", "result", { build: "d", outcome: "passed" }, failed("Closed"), X);
        await refuse(
          app,
          "n4",
          "take",
          { build: "c", who: "ann" },
          failed("Taken", { by: "bob" }),
          X,
        );
        await refuse(
          app,
          "n5",
          "snooze",
          { build: "c", who: "ann", until: 1 },
          failed("NotYours", { by: "bob" }),
          X,
        );
        await refuse(
          app,
          "n6",
          "close",
          { build: "c", who: "ann" },
          failed("NotYours", { by: "bob" }),
          X,
        );
        expect(await app.send("n7", "result", { build: "a", outcome: "passed" })).toEqual(
          ok({ build: "a", outcome: "passed" }),
        );
        expect(await app.send("n8", "result", { build: "b", outcome: "failed" })).toEqual(
          ok({ build: "b", outcome: "failed" }),
        );
        expect(await app.send("n9", "take", { build: "a", who: "ann" })).toEqual(
          ok({ build: "a", who: "ann" }),
        );
        expect(await app.send("n10", "snooze", { build: "c", who: "bob", until: 8 })).toEqual(
          ok({ build: "c", until: 8 }),
        );
        expect(await app.send("n11", "close", { build: "b", who: "cy" })).toEqual(
          ok({ build: "b" }),
        );
        expect(await app.events()).toEqual([
          ...HISTORY_EVENTS,
          { tag: "finished", data: { build: "a", outcome: "passed" } },
          { tag: "taken", data: { build: "a", who: "ann" } },
          { tag: "snoozed", data: { build: "c", until: 8 } },
          { tag: "closed", data: { build: "b", by: "cy" } },
        ]);
        expect(await build(app, "a")).toEqual({
          build: "a",
          who: "ann",
          state: "taken",
          outcome: "passed",
          by: "ann",
          until: null,
        });
        await survives(app, X);
      },
    ),
    t(
      "again: a failed ready build goes back to waiting at attempt 2, then a result makes it ready",
      failedReady,
      async (app) => {
        expect(await app.send("s", "snooze", { build: "web-41", who: "bob", until: 50 })).toEqual(
          ok({ build: "web-41", until: 50 }),
        );
        expect(await app.send("a1", "again", { build: "web-41", who: "bob" })).toEqual(
          ok({ build: "web-41", attempt: 2 }),
        );
        expect(await build(app, "web-41")).toEqual({
          build: "web-41",
          who: "ann",
          state: "waiting",
          outcome: null,
          by: null,
          until: null,
        });
        expect(await app.read("waiting")).toEqual(ok(["web-41"]));
        expect(await app.read("inbox", { now: 100 })).toEqual(ok([]));
        expect(await app.read("attempts", { build: "web-41" })).toEqual(
          ok([
            { attempt: 1, outcome: "failed" },
            { attempt: 2, outcome: null },
          ]),
        );
        expect(await tags(app, "asked-again")).toEqual([
          { tag: "asked-again", data: { build: "web-41", who: "bob", attempt: 2 } },
        ]);
        await survives(app, X);
        expect(
          await app.send("r4", "result", { build: "web-41", outcome: "passed", attempt: 2 }),
        ).toMatchObject(ok({ build: "web-41", outcome: "passed" }));
        expect(await build(app, "web-41")).toEqual({
          build: "web-41",
          who: "ann",
          state: "ready",
          outcome: "passed",
          by: null,
          until: null,
        });
        expect(await app.read("inbox", { now: 0 })).toEqual(
          ok([{ build: "web-41", outcome: "passed" }]),
        );
        expect(await app.read("waiting")).toEqual(ok([]));
        expect(
          await app.send("r5", "result", { build: "web-41", outcome: "passed", attempt: 2 }),
        ).toMatchObject(ok({ build: "web-41", outcome: "passed" }));
        expect(await app.events()).toEqual([
          { tag: "asked", data: { build: "web-41", who: "ann" } },
          { tag: "finished", data: { build: "web-41", outcome: "failed" } },
          { tag: "snoozed", data: { build: "web-41", until: 50 } },
          { tag: "asked-again", data: { build: "web-41", who: "bob", attempt: 2 } },
          { tag: "finished-again", data: { build: "web-41", outcome: "passed", attempt: 2 } },
        ]);
        await survives(app, X);
      },
    ),
    t(
      "again: a taken build keeps its person, leaves mine while waiting, and is taken again with no new take",
      async (app) => {
        await failedReady(app);
        await app.send("t", "take", { build: "web-41", who: "bob" });
        await app.send("s", "snooze", { build: "web-41", who: "bob", until: 50 });
      },
      async (app) => {
        expect(await app.send("a1", "again", { build: "web-41", who: "cy" })).toEqual(
          ok({ build: "web-41", attempt: 2 }),
        );
        expect(await build(app, "web-41")).toEqual({
          build: "web-41",
          who: "ann",
          state: "waiting",
          outcome: null,
          by: "bob",
          until: null,
        });
        expect(await app.read("mine", { who: "bob", now: 100 })).toEqual(ok([]));
        expect(await app.read("inbox", { now: 100 })).toEqual(ok([]));
        expect(await app.read("waiting")).toEqual(ok(["web-41"]));
        await survives(app, X);
        expect(
          await app.send("r", "result", { build: "web-41", outcome: "failed", attempt: 2 }),
        ).toMatchObject(ok({ build: "web-41", outcome: "failed" }));
        expect(await build(app, "web-41")).toEqual({
          build: "web-41",
          who: "ann",
          state: "taken",
          outcome: "failed",
          by: "bob",
          until: null,
        });
        expect(await app.read("mine", { who: "bob", now: 0 })).toEqual(
          ok([{ build: "web-41", outcome: "failed" }]),
        );
        expect(await app.read("inbox", { now: 0 })).toEqual(ok([]));
        expect(await tags(app, "taken")).toEqual([
          { tag: "taken", data: { build: "web-41", who: "bob" } },
        ]);
        expect(await tags(app, "finished")).toHaveLength(1);
        await survives(app, X);
      },
    ),
    t(
      "again: Unknown, Closed, Waiting and Passed, and they change nothing",
      async (app) => {
        await history(app);
        await app.send("x1", "ask", { build: "web-41", who: "ann" });
        await app.send("x2", "result", { build: "web-41", outcome: "failed" });
        await app.send("x3", "close", { build: "web-41", who: "ann" });
      },
      async (app) => {
        await refuse(
          app,
          "f1",
          "again",
          { build: "nope", who: "ann" },
          failed("Unknown", { build: "nope" }),
          X,
        );
        await refuse(app, "f2", "again", { build: "d", who: "ann" }, failed("Closed"), X);
        await refuse(app, "f3", "again", { build: "web-41", who: "ann" }, failed("Closed"), X);
        await refuse(app, "f4", "again", { build: "a", who: "ann" }, failed("Waiting"), X);
        await refuse(app, "f5", "again", { build: "c", who: "bob" }, failed("Passed"), X);
        expect(await app.send("g", "again", { build: "b", who: "ann" })).toEqual(
          ok({ build: "b", attempt: 2 }),
        );
        await refuse(app, "f6", "again", { build: "b", who: "ann" }, failed("Waiting"), X);
        expect(await tags(app, "asked-again")).toHaveLength(1);
        await app.reopen();
        expect(await app.send("f6", "again", { build: "b", who: "ann" })).toEqual(
          failed("Waiting"),
        );
        expect(await app.send("f5", "again", { build: "c", who: "bob" })).toEqual(failed("Passed"));
      },
    ),
    t(
      "result with an attempt: none means 1, an old attempt is Stale unless it repeats, Stale sits between Closed and Settled",
      failedReady,
      async (app) => {
        expect(
          await app.send("e1", "result", { build: "web-41", outcome: "failed", attempt: 1 }),
        ).toMatchObject(ok({ build: "web-41", outcome: "failed" }));
        await refuse(
          app,
          "e2",
          "result",
          { build: "web-41", outcome: "passed", attempt: 1 },
          failed("Settled", { outcome: "failed" }),
          X,
        );
        await app.send("a1", "again", { build: "web-41", who: "ann" });
        await refuse(
          app,
          "e3",
          "result",
          { build: "web-41", outcome: "passed" },
          failed("Stale", { attempt: 2 }),
          X,
        );
        await refuse(
          app,
          "e4",
          "result",
          { build: "web-41", outcome: "passed", attempt: 1 },
          failed("Stale", { attempt: 2 }),
          X,
        );
        const before = await picture(app, X);
        expect(await app.send("e5", "result", { build: "web-41", outcome: "failed" })).toEqual(
          ok({ build: "web-41", outcome: "failed" }),
        );
        expect(await picture(app, X)).toEqual(before);
        expect(
          await app.send("e6", "result", { build: "web-41", outcome: "failed", attempt: 2 }),
        ).toMatchObject(ok({ build: "web-41", outcome: "failed" }));
        await refuse(
          app,
          "e7",
          "result",
          { build: "web-41", outcome: "passed", attempt: 2 },
          failed("Settled", { outcome: "failed" }),
          X,
        );
        await refuse(
          app,
          "e8",
          "result",
          { build: "web-41", outcome: "passed", attempt: 1 },
          failed("Stale", { attempt: 2 }),
          X,
        );
        await refuse(
          app,
          "e9",
          "result",
          { build: "nope", outcome: "passed", attempt: 3 },
          failed("Unknown", { build: "nope" }),
          X,
        );
        expect(await app.send("a2", "again", { build: "web-41", who: "bob" })).toEqual(
          ok({ build: "web-41", attempt: 3 }),
        );
        await refuse(
          app,
          "e10",
          "result",
          { build: "web-41", outcome: "passed", attempt: 2 },
          failed("Stale", { attempt: 3 }),
          X,
        );
        expect(
          await app.send("e11", "result", { build: "web-41", outcome: "passed", attempt: 3 }),
        ).toMatchObject(ok({ build: "web-41", outcome: "passed" }));
        expect(await app.read("attempts", { build: "web-41" })).toEqual(
          ok([
            { attempt: 1, outcome: "failed" },
            { attempt: 2, outcome: "failed" },
            { attempt: 3, outcome: "passed" },
          ]),
        );
        expect(await tags(app, "finished")).toEqual([
          { tag: "finished", data: { build: "web-41", outcome: "failed" } },
        ]);
        expect(await tags(app, "finished-again")).toEqual([
          { tag: "finished-again", data: { build: "web-41", outcome: "failed", attempt: 2 } },
          { tag: "finished-again", data: { build: "web-41", outcome: "passed", attempt: 3 } },
        ]);
        expect(await tags(app, "asked-again")).toEqual([
          { tag: "asked-again", data: { build: "web-41", who: "ann", attempt: 2 } },
          { tag: "asked-again", data: { build: "web-41", who: "bob", attempt: 3 } },
        ]);
        await refuse(app, "e12", "again", { build: "web-41", who: "ann" }, failed("Passed"), X);
        expect(await app.send("c", "close", { build: "web-41", who: "ann" })).toEqual(
          ok({ build: "web-41" }),
        );
        await refuse(
          app,
          "e13",
          "result",
          { build: "web-41", outcome: "passed", attempt: 1 },
          failed("Closed"),
          X,
        );
        await survives(app, X);
      },
    ),
    t(
      "again at the same moment by two people: one new attempt, the other is Waiting",
      failedReady,
      async (app) => {
        const [x, y] = await Promise.all([
          app.send("a1", "again", { build: "web-41", who: "ann" }),
          app.send("a2", "again", { build: "web-41", who: "bob" }),
        ]);
        const winner = "ok" in x ? "ann" : "bob";
        expect(winner === "ann" ? x : y).toEqual(ok({ build: "web-41", attempt: 2 }));
        expect(winner === "ann" ? y : x).toEqual(failed("Waiting"));
        expect(await tags(app, "asked-again")).toEqual([
          { tag: "asked-again", data: { build: "web-41", who: winner, attempt: 2 } },
        ]);
        await survives(app, X);
      },
    ),
    t(
      "the lost reply and the reopen in the middle, steps 1 to 5",
      async (app) => {
        expect(await app.send("ask", "ask", { build: "web-41", who: "ann" })).toEqual(
          ok({ build: "web-41" }),
        );
        expect(await app.send("r1", "result", { build: "web-41", outcome: "failed" })).toEqual(
          ok({ build: "web-41", outcome: "failed" }),
        );
      },
      async (app) => {
        await app.send("a1", "again", { build: "web-41", who: "ann" });
        await app.reopen();
        expect(await app.send("a1", "again", { build: "web-41", who: "ann" })).toEqual(
          ok({ build: "web-41", attempt: 2 }),
        );
        expect(await tags(app, "asked-again")).toEqual([
          { tag: "asked-again", data: { build: "web-41", who: "ann", attempt: 2 } },
        ]);
        const waiting = await picture(app, X);
        expect(await app.send("r1", "result", { build: "web-41", outcome: "failed" })).toEqual(
          ok({ build: "web-41", outcome: "failed" }),
        );
        expect(await picture(app, X)).toEqual(waiting);
        expect(await build(app, "web-41")).toMatchObject({ state: "waiting", outcome: null });
        expect(await app.send("r2", "result", { build: "web-41", outcome: "failed" })).toEqual(
          ok({ build: "web-41", outcome: "failed" }),
        );
        expect(await app.send("r3", "result", { build: "web-41", outcome: "passed" })).toEqual(
          failed("Stale", { attempt: 2 }),
        );
        expect(await picture(app, X)).toEqual(waiting);
        expect(
          await app.send("r4", "result", { build: "web-41", outcome: "passed", attempt: 2 }),
        ).toMatchObject(ok({ build: "web-41", outcome: "passed" }));
        await app.reopen();
        expect(await app.read("attempts", { build: "web-41" })).toEqual(
          ok([
            { attempt: 1, outcome: "failed" },
            { attempt: 2, outcome: "passed" },
          ]),
        );
        expect(await app.send("a2", "again", { build: "web-41", who: "ann" })).toEqual(
          failed("Passed"),
        );
        expect(await app.send("a1", "again", { build: "web-41", who: "ann" })).toEqual(
          ok({ build: "web-41", attempt: 2 }),
        );
        expect(await app.send("r3", "result", { build: "web-41", outcome: "passed" })).toEqual(
          failed("Stale", { attempt: 2 }),
        );
        expect(await app.events()).toEqual([
          { tag: "asked", data: { build: "web-41", who: "ann" } },
          { tag: "finished", data: { build: "web-41", outcome: "failed" } },
          { tag: "asked-again", data: { build: "web-41", who: "ann", attempt: 2 } },
          { tag: "finished-again", data: { build: "web-41", outcome: "passed", attempt: 2 } },
        ]);
        expect(await build(app, "web-41")).toEqual({
          build: "web-41",
          who: "ann",
          state: "ready",
          outcome: "passed",
          by: null,
          until: null,
        });
      },
    ),
    ...prefix("the starting behavior on the changed version", startList(switched)),
  ];
};

const declare = (name: string, checks: Check[]): void => {
  describe(name, () => {
    for (const check of checks) it(check.name, check.run);
  });
};

export const startChecks = (name: string, open: Open): void => declare(name, startList(open));

export const changeChecks = (name: string, before: Open, after: Open): void =>
  declare(name, changeList(before, after));
