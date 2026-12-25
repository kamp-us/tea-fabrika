/**
 * Deletion 3: the first case each cut loses, where the copied tests of candidate 2 do not show it. Each test sets its
 * own cut, and each passes by asserting what is lost.
 */
import { afterEach, describe, expect, it } from "vitest";

import { folder, open, until } from "../../test/kit.ts";
import { Bank, BankLive, cut, Jobs, JobsLive, Notes, notesLayer, outside } from "./pages.ts";

const none = { ...cut };
afterEach(() => {
  Object.assign(cut, none);
  outside.hold = undefined;
});
const texts = async (p: Awaited<ReturnType<typeof open>>) =>
  ((await p.read("active")) as ReadonlyArray<{ text: string }>).map(({ text }) => text).join(",");
const stale = async () => {
  const p = await open(folder(), Notes, notesLayer(["undo"]));
  await p.ask("save", { text: "a" });
  const old = await p.read("nextUndo");
  await p.ask("save", { text: "b" });
  const answer = await p.ask("undo", { edit: old.edit });
  const left = await texts(p);
  await p.kill();
  return `${answer} ${left}`;
};
const twoBooks = async () => {
  const dir = folder();
  const a = await open(dir, Notes, notesLayer(["undo"]), "a");
  const b = await open(dir, Notes, notesLayer(["undo"]), "b");
  await a.ask("save", { text: "mine" });
  await b.ask("save", { text: "yours" });
  const answer = await b.ask("undo", { edit: (await a.read("nextUndo")).edit });
  const left = `${answer} a=${await texts(a)} b=${await texts(b)}`;
  await a.kill();
  await b.kill();
  return left;
};
const bank = async () => {
  const p = await open(folder(), Bank, BankLive);
  await p.ask("open", { id: "a", amount: 100 });
  await p.ask("open", { id: "b", amount: 0 });
  await p.ask("transfer", { from: "a", to: "b", amount: 30 });
  const next = await p.read("nextUndo");
  const answer = next._tag === "Ready" ? await p.ask("undo", { edit: next.edit }) : "no button";
  const left = `${next._tag} ${next.of} ${next.reason ?? ""}, ${answer}, total ${await p.read("total")}`;
  await p.kill();
  return left;
};
const jobs = async () => {
  let release!: () => void;
  outside.hold = new Promise<void>((resolve) => (release = resolve));
  const p = await open(folder(), Jobs, JobsLive);
  await p.ask("start", { url: "u" });
  const next = await p.read("nextUndo");
  const answer = next._tag === "Ready" ? await p.ask("undo", { edit: next.edit }) : "no button";
  const during = JSON.stringify(await p.read("jobs"));
  release();
  await until(async () => true, 200);
  await new Promise((resolve) => setTimeout(resolve, 200));
  const left = `${next._tag} ${next.reason ?? ""}, ${answer}, during ${during}, after ${JSON.stringify(await p.read("jobs"))}`;
  await p.kill();
  return left;
};

describe("what each cut loses first", () => {
  it("control: nothing cut. An old button says `changed`, another notebook's button says `changed`, a transfer goes back, a step that asked is blocked", async () => {
    expect(await stale()).toBe("changed a,b");
    expect(await twoBooks()).toBe("changed a=mine b=yours");
    expect(await bank()).toBe("Ready transfer , undone, total 100");
    expect(await jobs()).toMatch(/^Blocked asked, no button, .*"status":"done","size":100/);
  });

  it("LOST with the held button: a button read before a second save takes back the SECOND save. The reader pressed `undo save a` and lost `b`", async () => {
    cut.button = true;
    expect(await stale()).toBe("undone a");
  });

  it("LOST with the held button: a click meant for notebook A, sent to notebook B, takes back B's note", async () => {
    cut.button = true;
    expect(await twoBooks()).toBe("undone a=mine b=");
  });

  it("LOST with the captured identity (`place` in place of `origin`): the button is held, and A's button still takes back B's note", async () => {
    cut.place = true;
    expect(await twoBooks()).toBe("undone a=mine b=");
    // In one notebook the place is enough: the old button still says `changed`.
    expect(await stale()).toBe("changed a,b");
  });

  it("LOST with `family`: a transfer is no edit. The first `open` is `Blocked, shared` and stays on top for good, so Bank has no Undo at all", async () => {
    cut.family = true;
    expect(await bank()).toBe("Blocked open shared, no button, total 100");
  });

  it("LOST with `family` and `restores`: the button says `Ready, open` and the click answers `blocked`. A button that lies", async () => {
    cut.family = true;
    cut.restores = true;
    expect(await bank()).toBe("Ready open , blocked, total 100");
  });

  it("NOT LOST on these pages with `restores` alone: every reversible state on them is named to Undo, so the whole-step rule gives the same answers", async () => {
    cut.restores = true;
    expect(await bank()).toBe("Ready transfer , undone, total 100");
    expect(await stale()).toBe("changed a,b");
  });

  it("LOST with `asks`: the job is taken back while its fetch runs. The outside work is done and paid for, and its answer lands on no job", async () => {
    cut.asks = true;
    expect(await jobs()).toBe("Ready , undone, during [], after []");
  });
});
