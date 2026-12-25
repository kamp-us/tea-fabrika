/**
 * What the change costs beyond the notebook: `edit` is added to the notebook and passed through by the first
 * build's host, and nothing else is touched. Each `it.fails` is a wanted behavior that this naive build lacks.
 */
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

import { describe, expect, it } from "vitest";

import type { App, Open } from "../../study/port.ts";
import { open as c2 } from "./naive/c2.ts";
import { open as rival } from "./naive/rival.ts";

const start = async (open: Open): Promise<App> => {
  const app = await open(fs.mkdtempSync(path.join(os.tmpdir(), "split-naive-")));
  await app.send("s1", "save", { text: "see a.ts" });
  await app.send("c", "connect", {});
  await app.send("m1", "changed", { path: "a.ts" });
  await app.send("e1", "edit", { id: 1, text: "see b.ts" });
  return app;
};
const heard = async (open: Open) => {
  const app = await start(open);
  const reply = await app.send("m2", "changed", { path: "b.ts" });
  await app.close();
  expect(reply).toEqual({ ok: { path: "b.ts", notes: [1] } });
};
const ordered = async (open: Open) => {
  const app = await start(open);
  const events = await app.events();
  await app.close();
  expect(events.map(({ tag }) => tag)).toEqual(["saved", "matched", "edited"]);
};

describe("the naive build: the notebook edits, the rest is the first build", () => {
  it.fails("the rival: Brief hears the edit", () => heard(rival));
  it.fails("the rival: `edited` is announced in its place", () => ordered(rival));
  it("candidate 2: Brief hears the edit", () => heard(c2));
  it.fails("candidate 2: `edited` is announced in its place", () => ordered(c2));
});
