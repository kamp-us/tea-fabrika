/** The feed under attack: an edit, a reopen, a resend, a forged place, a step that dies, a notebook that was swapped. */
import { mkdirSync, rmSync } from "node:fs";
import { join } from "node:path";

import { Effect, Scope } from "effect";
import { describe, expect, it } from "vitest";

import { flat, folder, open as openProgram, rows, until } from "../../test/kit.ts";
import { Brief, briefLive, ears } from "./brief.ts";
import * as Listen from "./Listen.ts";
import { Notebook, NotebookLive } from "./notebook.ts";
import { open } from "./open.ts";

const ok = (reply: unknown) => (reply as { ok: any }).ok;
/** The two programs by hand, so a test can kill one of them. */
const pair = (dir: string) => {
  mkdirSync(join(dir, "notebook"), { recursive: true });
  mkdirSync(join(dir, "brief"), { recursive: true });
  const book = () => openProgram(join(dir, "notebook"), Notebook, NotebookLive);
  const brief = async (
    notebook: Awaited<ReturnType<typeof book>>,
    how: Parameters<typeof briefLive>[0] = {},
  ) => {
    const b = await openProgram(join(dir, "brief"), Brief, briefLive(how));
    const feed = await b.run(
      Effect.provideService(Listen.open(ears, notebook.p, b.p), Scope.Scope, b.scope),
    );
    return { ...b, caughtUp: () => b.run(feed.caughtUp) };
  };
  return { book, brief, hears: () => rows(join(dir, "brief"), "inbox/p").length };
};

describe("control", () => {
  it("Brief hears with no input to Brief at all: the feed runs by itself", async () => {
    const { book, brief } = pair(folder());
    const notebook = await book();
    const b = await brief(notebook);
    await notebook.ask("save", { text: "fix a.ts" });
    await until(async () => (await b.read("ears")).at > 0);
    await b.ask("connect", {});
    expect(await b.ask("changed", { path: "a.ts" })).toEqual({ path: "a.ts", notes: [1] });
  });
});

describe("an edit", () => {
  it("is heard, and a resend after it gives the first reply (the input of late/q1-counter)", async () => {
    const app = await open(folder());
    ok(await app.send("s1", "save", { text: "fix a.ts" }));
    expect(ok(await app.send("c1", "connect", {}))).toEqual({ heard: 1 });
    expect(ok(await app.send("m1", "changed", { path: "a.ts" }))).toEqual({
      path: "a.ts",
      notes: [1],
    });
    expect(ok(await app.send("e1", "edit", { id: 1, text: "fix b.ts" }))).toEqual({
      id: 1,
      text: "fix b.ts",
    });
    expect(ok(await app.send("m1", "changed", { path: "a.ts" }))).toEqual({
      path: "a.ts",
      notes: [1],
    });
    expect(ok(await app.send("m2", "changed", { path: "a.ts" }))).toEqual({
      path: "a.ts",
      notes: [],
    });
    expect(ok(await app.send("m3", "changed", { path: "b.ts" }))).toEqual({
      path: "b.ts",
      notes: [1],
    });
    await app.reopen();
    expect(ok(await app.send("m1", "changed", { path: "a.ts" }))).toEqual({
      path: "a.ts",
      notes: [1],
    });
    expect(ok(await app.send("c1", "connect", {}))).toEqual({ heard: 1 });
    expect((await app.events()).map((e) => e.tag)).toEqual([
      "saved",
      "matched",
      "matched",
      "matched",
    ]);
    await app.close();
  });
});

describe("recovery and repetition", () => {
  it("none lost, none twice: Brief is down for two saves and one edit, then both are killed", async () => {
    const dir = folder();
    const { book, brief, hears } = pair(dir);
    let notebook = await book();
    let b = await brief(notebook);
    await notebook.ask("save", { text: "one a.ts" });
    await b.caughtUp();
    await b.kill();
    await notebook.ask("save", { text: "two a.ts" });
    await notebook.ask("save", { text: "three" });
    await notebook.ask("edit", { id: 3, text: "three a.ts" });
    b = await brief(notebook);
    await b.caughtUp();
    expect(hears()).toBe(4);
    await notebook.kill();
    await b.kill();
    notebook = await book();
    b = await brief(notebook);
    await b.caughtUp();
    await b.caughtUp();
    expect(hears()).toBe(4); // A reopen carried nothing again: the place was read from Brief's record.
    await b.ask("connect", {});
    expect(await b.ask("changed", { path: "a.ts" })).toEqual({ path: "a.ts", notes: [1, 2, 3] });
    expect(await b.read("ears")).toEqual({ at: 5, index: 0 });
  });

  it("the same event sent again by hand, under its id and under a new id, changes nothing", async () => {
    const { book, brief } = pair(folder());
    const notebook = await book();
    const b = await brief(notebook);
    await notebook.ask("save", { text: "one" });
    await notebook.ask("edit", { id: 1, text: "uno" });
    await b.caughtUp();
    const place = await b.read("ears");
    const old = { at: 2, index: 1, event: { id: 1, text: "one" } };
    await b.ask("hear", old, "hear:notebook:2.1");
    await b.ask("hear", old, "someone-else");
    expect(await b.read("ears")).toEqual(place);
    await b.ask("connect", {});
    await notebook.ask("save", { text: "one more" });
    await b.caughtUp();
    expect(await b.ask("changed", { path: "one" })).toEqual({ path: "one", notes: [2] });
  });
});

describe("what still breaks it", () => {
  it("a forged place far ahead makes Brief deaf for good, with no error anywhere", async () => {
    const { book, brief } = pair(folder());
    const notebook = await book();
    const b = await brief(notebook);
    await b.ask("hear", { at: 1000, index: 0, event: { id: 9, text: "a lie a.ts" } });
    await notebook.ask("save", { text: "true a.ts" });
    await b.caughtUp();
    await b.ask("connect", {});
    expect(await b.ask("changed", { path: "a.ts" })).toEqual({ path: "a.ts", notes: [9] });
  });

  it("a notebook that starts over under a Brief that kept its place: the first notes are not heard", async () => {
    const dir = folder();
    const { book, brief } = pair(dir);
    let notebook = await book();
    let b = await brief(notebook);
    await notebook.ask("save", { text: "old a.ts" });
    await notebook.ask("save", { text: "old two a.ts" });
    await b.caughtUp();
    await notebook.kill();
    await b.kill();
    rmSync(join(dir, "notebook"), { recursive: true });
    mkdirSync(join(dir, "notebook"));
    notebook = await book();
    b = await brief(notebook);
    await notebook.ask("save", { text: "new b.ts" });
    await b.caughtUp();
    await b.ask("connect", {});
    expect(await b.ask("changed", { path: "b.ts" })).toEqual({ path: "b.ts", notes: [] });
    expect(await b.ask("changed", { path: "a.ts" })).toEqual({ path: "a.ts", notes: [1, 2] });
  });

  it("a hearing that dies blocks the feed and loses nothing: mended code hears it after a reopen", async () => {
    const dir = folder();
    const { book, brief, hears } = pair(dir);
    const notebook = await book();
    let b = await brief(notebook, { chokes: 2 });
    for (const text of ["one a.ts", "two a.ts", "three a.ts"]) await notebook.ask("save", { text });
    const failed = (error: unknown) => `FAILED ${flat(error)}`;
    expect(await b.caughtUp().then(() => "caught up", failed)).toContain(
      "died: brief: a bug in hear",
    );
    expect(await b.read("ears")).toEqual({ at: 2, index: 1 }); // Note 3 waits behind note 2.
    await b.ask("connect", {});
    expect(await b.ask("changed", { path: "a.ts" })).toEqual({ path: "a.ts", notes: [1] });
    await b.kill();
    b = await brief(notebook); // New code without the bug, on the same record.
    await b.caughtUp();
    expect(await b.ask("changed", { path: "a.ts" })).toEqual({ path: "a.ts", notes: [1, 2, 3] });
    expect(hears()).toBe(2 + 3 + 2); // One hearing and the refused one, three inputs, two hearings by the new code.
  });
});

describe("the declaration", () => {
  it("an event, an input or a place the contracts do not have does not compile", () => {
    const hears = Listen.hears<typeof Notebook, typeof Brief>();
    const good = { name: "notebook", event: "wrote", input: "hear", place: "ears" } as const;
    // @ts-expect-error the notebook has no event of this name
    hears({ ...good, event: "erased" });
    // @ts-expect-error `saved` has no text, so `hear` cannot take it
    hears({ ...good, event: "saved" });
    // @ts-expect-error `changed` does not take an event with its place
    hears({ ...good, input: "changed" });
    // @ts-expect-error Brief has no output of this name
    hears({ ...good, place: "known" });
    expect(hears(good)).toEqual(ears);
  });
});
