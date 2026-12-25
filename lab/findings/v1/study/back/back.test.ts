/**
 * Going back: the public client plays n moves on the CHANGED version, then the folder is opened by the author's
 * first version and the client plays on. The control is the forward direction, which passes on all four.
 */
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { open as notesC2 } from "../notes/c2/open.ts";
import { playAcross as playNotes } from "../notes/client/run.ts";
import { open as notesC2After } from "../notes/maintainer/c2/open.ts";
import { open as notesC2Moved } from "../notes/maintainer/probe/open.ts";
import { open as notesRivalAfter } from "../notes/maintainer/rival/open.ts";
import { open as notesRival } from "../notes/rival/open.ts";
import type { Open } from "../port.ts";
import { open as resC2 } from "../reservations/c2/open.ts";
import { playAcross as playRes } from "../reservations/client/run.ts";
import { open as resC2After } from "../reservations/maintainer/c2/open.ts";
import { open as resRivalAfter } from "../reservations/maintainer/rival/open.ts";
import { open as resRival } from "../reservations/rival/open.ts";

const outcome = async (run: () => Promise<{ readonly first: unknown }>) => {
  try {
    const { first } = await run();
    return first === null
      ? "opens, client plays on"
      : `opens, differs: ${JSON.stringify(first).slice(0, 260)}`;
  } catch (error) {
    return `refused: ${String(error).split("\n")[0]!.slice(0, 260)}`;
  }
};

const cases = [
  ["reservations, candidate 2", (n: number) => playRes(resC2After, resC2, n)],
  ["reservations, the rival", (n: number) => playRes(resRivalAfter, resRival, n)],
  ["notes, candidate 2, two states by hand", (n: number) => playNotes(notesC2After, notesC2, n)],
  [
    "notes, candidate 2, the kernel's migration",
    (n: number) => playNotes(notesC2Moved, notesC2, n),
  ],
  ["notes, the rival", (n: number) => playNotes(notesRivalAfter, notesRival, n)],
] as const;

describe("going back to the first version after n moves on the changed one", () => {
  for (const [name, run] of cases)
    it(name, async () => {
      const seen: Record<string, string> = {};
      for (const n of [1, 8, 20]) seen[`after ${n}`] = await outcome(() => run(n));
      console.log(name, JSON.stringify(seen, null, 1));
      // Never a wrong answer: either the first version opens and the client plays on, or the open is refused by name.
      for (const one of Object.values(seen))
        expect(one).toMatch(/^opens, client plays on$|^refused: .*NotOpened/);
    });
});

/** The waiting list in use: one hold, one person in line, then the first version opens the folder. */
const used = async (after: Open, before: Open) => {
  const dir = mkdtempSync(join(tmpdir(), "back-"));
  const app = await after(dir);
  const claimed = await app.send("m1", "claim", { room: "oak", hour: 9, who: "Ada" });
  const waited = await app.send("m2", "wait", { room: "oak", hour: 9, who: "Ben" });
  await app.close();
  try {
    const old = await before(dir);
    const holder = await old.read("holder", { room: "oak", hour: 9 });
    const canceled = await old.send("m3", "cancel", { room: "oak", hour: 9, who: "Ada" });
    const then = await old.read("holder", { room: "oak", hour: 9 });
    await old.close();
    return { claimed, waited, back: "opens", holder, canceled, then };
  } catch (error) {
    return { claimed, waited, back: `refused: ${String(error).split("\n")[0]!.slice(0, 200)}` };
  }
};

describe("going back with one person in the waiting line", () => {
  it("candidate 2", async () => {
    const seen = await used(resC2After, resC2);
    console.log("line in use, candidate 2", JSON.stringify(seen));
    expect(seen.back).toMatch(/refused/);
  });
  it("the rival", async () => {
    const seen = await used(resRivalAfter, resRival);
    console.log("line in use, the rival", JSON.stringify(seen));
    expect(seen.back).toMatch(/refused.*excess property at \["waits"\]/);
  });
});
