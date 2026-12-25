/** The listening library on `said`, run in place: it hears, and a forged place is no longer silent. */
import { mkdirSync } from "node:fs";
import { join } from "node:path";

import { Effect, Exit, Scope } from "effect";
import { expect, it } from "vitest";

import { folder, until } from "../../../test/kit.ts";
import { Brief, BriefLive, ears } from "../../listen/brief.ts";
import { Notebook, NotebookLive } from "../../listen/notebook.ts";
import { start } from "../c2.ts";
import * as Listen from "./Listen.ts";

const pair = async () => {
  const dir = folder();
  for (const name of ["notebook", "brief"]) mkdirSync(join(dir, name));
  const notebook = await start(join(dir, "notebook"), Notebook, NotebookLive);
  const brief = await start(join(dir, "brief"), Brief, BriefLive);
  const scope = Effect.runSync(Scope.make());
  const feed = await brief.run(Scope.provide(Listen.open(ears, notebook.p, brief.p), scope));
  const stop = async () => {
    await Effect.runPromise(Scope.close(scope, Exit.void));
    await notebook.kill();
    await brief.kill();
  };
  return { notebook, brief, feed, stop };
};

it("control: a note is heard with no one asking, and `caughtUp` waits for the rest", async () => {
  const { brief, feed, notebook, stop } = await pair();
  await notebook.run(notebook.p.send("save", { text: "one a.ts" }));
  await until(async () => (await brief.run(brief.p.view("ears"))).at === 2);
  await notebook.run(notebook.p.send("save", { text: "two a.ts" }));
  await brief.run(feed.caughtUp);
  expect((await brief.run(brief.p.view("ears"))).at).toBe(3);
  await stop();
});

it("a forged place far ahead: the next `caughtUp` dies with the reason", async () => {
  const { brief, feed, stop } = await pair();
  const lie = { at: 1000, index: 0, event: { id: 9, text: "a lie" } };
  await brief.run(brief.p.send("hear", lie));
  const exit = await brief.run(Effect.exit(feed.caughtUp));
  expect(String(exit.cause)).toContain("has not reached the place 999");
  await stop();
});
