/**
 * Q2. A handler writes its note and then answers with a value that cannot be saved, or dies. Three ways to recover, on the
 * same six moves: a good save, the bad one, a read, another save, a reopen with the same code, and a reopen with the code mended.
 */
import { afterEach, describe, expect, it } from "vitest";

import type { Recover } from "../../author/kalfa.ts";
import { book, fault } from "../Flawed.ts";
import { flat, folder, open, rows, said } from "./kit.ts";

afterEach(() => void (fault.kind = "value"));
const texts = (value: unknown) =>
  Array.isArray(value) ? value.map((note) => `${note.id}:${note.text}`).join(",") : "STOPPED";
const ended = (how: string) =>
  how.includes(`"Stopped"`)
    ? "stopped"
    : how.includes(`"Unanswerable"`)
      ? how.includes(`"kept":true`)
        ? "no answer, kept"
        : "no answer, nothing kept"
      : (/"id":(\d+)/.exec(how)?.[1] ?? how);

const run = async (kind: "value" | "die", recover: Recover) => {
  const { Book, BookLive } = book(recover);
  const dir = folder();
  fault.kind = kind;
  let p = await open(dir, Book, BookLive);
  const a = ended(await p.how("save", { text: "a" }, "m1"));
  const b = ended(await p.how("save", { text: "b" }, "m2"));
  const read = texts(
    await p.tryRead("all").then((value) => (typeof value === "string" ? null : value)),
  );
  const c = ended(await p.how("save", { text: "c" }, "m3"));
  await p.kill().catch(() => {});
  p = await open(dir, Book, BookLive);
  await new Promise((resolve) => setTimeout(resolve, 250));
  const reopened = texts(
    await p.tryRead("all").then((value) => (typeof value === "string" ? null : value)),
  );
  await p.kill().catch(() => {});
  fault.kind = "mended";
  p = await open(dir, Book, BookLive);
  await new Promise((resolve) => setTimeout(resolve, 250));
  const mended = texts(await p.read("all"));
  const again = ended(await p.how("save", { text: "b" }, "m2"));
  const anew = ended(await p.how("save", { text: "b" }, "m4"));
  const final = texts(await p.read("all"));
  const events = said(dir, "p").length;
  const steps = rows(dir, "steps/p")
    .filter(({ type }) => type !== "opened")
    .map(({ type }) => type)
    .join(",");
  await p.kill().catch(() => {});
  void flat;
  return { a, b, read, c, reopened, mended, again, anew, final, events, steps };
};

describe("an answer that cannot be saved, after the note was written", () => {
  it("stop, the kernel today: the notebook is shut to everyone until the code is mended. Then both waiting messages run in order, and the first id gets its right answer", async () => {
    expect(await run("value", "stop")).toEqual({
      a: "1",
      b: "stopped",
      read: "STOPPED",
      c: "stopped",
      reopened: "STOPPED",
      mended: "1:a,2:b,3:c",
      again: "2",
      anew: "4",
      final: "1:a,2:b,3:c,4:b",
      events: 4,
      steps: "step,step,step,step",
    });
  });

  it("refuse: the notebook stays open and nothing of the bad step is kept. The first id answers `no answer` for good, and a new message after the mend saves the note once", async () => {
    expect(await run("value", "refuse")).toEqual({
      a: "1",
      b: "no answer, nothing kept",
      read: "1:a",
      c: "2",
      reopened: "1:a,2:c",
      mended: "1:a,2:c",
      again: "no answer, nothing kept",
      anew: "3",
      final: "1:a,2:c,3:b",
      events: 3,
      steps: "step,failed,step,step",
    });
  });

  it("keep: the note and its event are kept and the answer says there was none. A caller who sends again after the mend has the note TWICE", async () => {
    expect(await run("value", "keep")).toEqual({
      a: "1",
      b: "no answer, kept",
      read: "1:a,2:b",
      c: "3",
      reopened: "1:a,2:b,3:c",
      mended: "1:a,2:b,3:c",
      again: "no answer, kept",
      anew: "4",
      final: "1:a,2:b,3:c,4:b",
      events: 4,
      steps: "step,step,step,step",
    });
  });
});

describe("a handler that dies after the note was written", () => {
  it("stop: the same as for a bad answer", async () => {
    expect(await run("die", "stop")).toMatchObject({
      b: "stopped",
      read: "STOPPED",
      reopened: "STOPPED",
      again: "2",
      final: "1:a,2:b,3:c,4:b",
    });
  });
  it.each(["refuse", "keep"] as const)(
    "%s: nothing is kept, for nobody knows how far the handler got",
    async (recover) => {
      expect(await run("die", recover)).toMatchObject({
        b: "no answer, nothing kept",
        read: "1:a",
        c: "2",
        again: "no answer, nothing kept",
        final: "1:a,2:c,3:b",
        steps: "step,failed,step,step",
      });
    },
  );
});
