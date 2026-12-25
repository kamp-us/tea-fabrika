/**
 * Ways to copy a record, on the 5-message trace of the week: two saves, an archive whose reply is lost, a copy, the
 * retry of the archive. Run: `npx vitest run findings/v1/w-copy/` from `lab/`.
 */
import { cpSync } from "node:fs";

import { describe, expect, it } from "vitest";

import { Notes, notesLayer } from "../candidate2/pages.ts";
import { flat, folder, open, rows } from "../test/kit.ts";
import { layoutB } from "../w-week/programs.ts";
import { layoutC } from "./layoutC.ts";

type Book = Awaited<ReturnType<typeof open>>;
const texts = async (p: Book) =>
  ((await p.read("active")) as ReadonlyArray<{ id: number; text: string }>)
    .map(({ id, text }) => `${id}:${text}`)
    .join(", ");
const MILK = `{"id":1,"text":"milk","archived":true}`;
const steps = (dir: string, id = "p") =>
  rows(dir, `steps/${id}`).filter((row) => row.type === "step").length;

/** The first three messages. The reply of the archive is "lost": the caller keeps only the message id `m3`. */
const before = async (milk = "milk") => {
  const dir = folder();
  const p = await open(dir, Notes, notesLayer(), "p");
  const first = await p.how("save", { text: milk }, "m1");
  await p.ask("save", { text: "eggs" }, "m2");
  const button = (await p.read("nextUndo")) as { edit: string };
  const lost = await p.how("archive", { id: 1 }, "m3");
  const shown = (await p.read("active")) as ReadonlyArray<{ id: number; text: string }>;
  await p.kill();
  const sent = rows(dir, "inbox/p").filter((row) => row.type === "input");
  return { dir, first, lost, shown, sent, button };
};
/** The host's copy: the whole store folder, taken while the record is stopped. */
const clone = (dir: string) => {
  const next = folder();
  cpSync(dir, next, { recursive: true });
  return next;
};

describe("1. controls", () => {
  it("in place (same record, layout B): the retry gets milk, and eggs stays", async () => {
    const { dir, lost } = await before();
    const p = await open(dir, Notes, layoutB(), "p");
    const ran = steps(dir);
    expect(await p.how("archive", { id: 1 }, "m3")).toBe(lost);
    expect(lost).toContain(MILK);
    expect([await texts(p), steps(dir)]).toEqual(["2:eggs", ran]);
  });
  it("(a) a copy from what is shown: the retry archives eggs", async () => {
    const { dir, shown } = await before();
    const p = await open(dir, Notes, layoutB(), "p-next");
    for (const each of shown) await p.ask("save", { text: each.text }, `moved-${each.id}`);
    expect(await p.how("archive", { id: 1 }, "m3")).toContain(`"text":"eggs","archived":true`);
    expect(await texts(p)).toBe("");
  });
});

describe("2b. the old inputs, replayed under their own ids", () => {
  it("right when the new code answers as the old code did (layout B)", async () => {
    const { dir, sent, lost } = await before();
    const p = await open(dir, Notes, layoutB(), "p-next");
    for (const row of sent) await p.how(row.body.input, row.body.payload, row.id.slice(3));
    expect(await p.how("archive", { id: 1 }, "m3")).toBe(lost);
    expect(await texts(p)).toBe("2:eggs");
  });
  it("wrong when it does not (layout C trims): one message, and its retry gets another answer than the caller holds", async () => {
    const { dir, sent, first } = await before(" milk");
    const p = await open(dir, Notes, layoutC(), "p-next");
    for (const row of sent) await p.how(row.body.input, row.body.payload, row.id.slice(3));
    const again = await p.how("save", { text: " milk" }, "m1");
    expect(first).toContain(`"text":" milk"`);
    expect(again).toContain(`"text":"milk"`);
    expect(again).not.toBe(first);
  });
});

describe("2c. the whole record copied by the host (states, inbox, saved answers, history)", () => {
  it.each([
    ["the same code", notesLayer],
    ["layout B", layoutB],
    ["layout C, which would answer differently", layoutC],
  ] as const)("%s: the retry gets its first answer and no step runs", async (_, layer) => {
    const { dir, lost, first } = await before(" milk");
    const next = clone(dir);
    const p = await open(next, Notes, layer(), "p");
    const ran = steps(next);
    expect(await p.how("archive", { id: 1 }, "m3")).toBe(lost);
    expect(await p.how("save", { text: " milk" }, "m1")).toBe(first);
    expect([await texts(p), steps(next)]).toEqual(["2:eggs", ran]);
    // Recovery and repetition: kill, open again, retry again.
    await p.kill();
    const q = await open(next, Notes, layer(), "p");
    expect(await q.how("archive", { id: 1 }, "m3")).toBe(lost);
    expect([await texts(q), steps(next)]).toEqual(["2:eggs", ran]);
  });
});

/**
 * 2d. A gate before the record, as the kernel would hold it: the record has a generation, the caller says which
 * generation it believes it talks to, and an older belief is refused before the inbox.
 */
const gated = (p: Book, generation: number) => ({
  how: async (believed: number, tag: string, data: unknown, message: string) =>
    believed < generation
      ? `{"_tag":"Failure","refused":"not known here","generation":${generation}}`
      : p.how(tag, data, message),
});

describe("2d. states only, and a refusal for a caller that believes in the old record", () => {
  it("a message id alone does not say its age: without the caller's word the retry runs as new", async () => {
    const { dir, shown } = await before();
    const p = await open(dir, Notes, layoutB(), "p-next");
    for (const each of shown) await p.ask("save", { text: each.text }, `moved-${each.id}`);
    expect(rows(dir, "inbox/p-next").some((row) => row.id.includes("m3"))).toBe(false);
  });
  it("note ids handed out anew: the caller is refused, reads, and cannot tell if milk was archived or which note is eggs", async () => {
    const { dir, shown } = await before();
    const p = await open(dir, Notes, layoutB(), "p-next");
    for (const each of shown) await p.ask("save", { text: each.text }, `moved-${each.id}`);
    const door = gated(p, 2);
    expect(await door.how(1, "archive", { id: 1 }, "m3")).toContain("not known here");
    // The read shows a note 1. The caller's question was "is note 1 gone?". The honest answer is hidden.
    expect(await texts(p)).toBe("1:eggs");
    // A caller that now sends its archive as a new message of generation 2 archives eggs.
    expect(await door.how(2, "archive", { id: 1 }, "m3-again")).toContain(`"text":"eggs"`);
  });
  it("note ids kept (the states copied below the program): the caller is refused, reads, sees note 1 is gone, and stops", async () => {
    const { dir } = await before();
    const next = clone(dir);
    const p = await open(next, Notes, layoutB(), "p");
    const door = gated(p, 2);
    expect(await door.how(1, "archive", { id: 1 }, "m3")).toContain("not known here");
    expect(await texts(p)).toBe("2:eggs");
  });
});

describe("2e. a new address", () => {
  it("the old record still lives: the retry to the old address gets the saved answer, and the new record never hears of it", async () => {
    const { dir, shown, lost } = await before();
    const fresh = await open(dir, Notes, layoutB(), "p-next");
    for (const each of shown) await fresh.ask("save", { text: each.text }, `moved-${each.id}`);
    const old = await open(dir, Notes, notesLayer(), "p");
    expect(await old.how("archive", { id: 1 }, "m3")).toBe(lost);
    expect([await texts(old), await texts(fresh)]).toEqual(["2:eggs", "1:eggs"]);
  });
  it("the old record is gone: the retry to the old address reaches an empty record and fails with Missing", async () => {
    const p = await open(folder(), Notes, notesLayer(), "p");
    expect(await p.how("archive", { id: 1 }, "m3")).toContain("Missing");
  });
});

describe("4. replay or new", () => {
  it("a lost request and a lost reply end the same for the caller: same bytes, same state", async () => {
    const lostReply = await before();
    const a = await open(lostReply.dir, Notes, notesLayer(), "p");
    const replayed = await a.how("archive", { id: 1 }, "m3");
    // The lost request: the archive never arrived, and the retry is its first run.
    const dir = folder();
    const b = await open(dir, Notes, notesLayer(), "p");
    await b.ask("save", { text: "milk" }, "m1");
    await b.ask("save", { text: "eggs" }, "m2");
    const fresh = await b.how("archive", { id: 1 }, "m3");
    expect(replayed).toBe(fresh);
    expect(await texts(a)).toBe(await texts(b));
  });
});

describe("5. the held Undo button across a whole-record copy", () => {
  it.each([
    ["the same code", notesLayer, "undone", "1:milk"],
    ["layout B", layoutB, "changed", "1:milk, 2:eggs"],
  ] as const)("%s: the click answers %s", async (_, layer, answer, shows) => {
    const dir = folder();
    const first = await open(dir, Notes, notesLayer(), "p");
    await first.ask("save", { text: "milk" }, "m1");
    await first.ask("save", { text: "eggs" }, "m2");
    const button = (await first.read("nextUndo")) as { edit: string };
    await first.kill();
    const p = await open(clone(dir), Notes, layer(), "p");
    expect([await p.ask("undo", { edit: button.edit }, "m3"), await texts(p)]).toEqual([
      answer,
      shows,
    ]);
  });
});

describe("6. two copies go apart", () => {
  it("one message id, sent to both, gets two answers, and each record is right by its own history", async () => {
    const { dir } = await before();
    const a = await open(dir, Notes, notesLayer(), "p");
    const b = await open(clone(dir), Notes, notesLayer(), "p");
    // Before they go apart, both hold the same saved answer.
    expect(await a.how("archive", { id: 1 }, "m3")).toBe(await b.how("archive", { id: 1 }, "m3"));
    await a.ask("save", { text: "tea" }, "m4");
    await b.ask("save", { text: "jam" }, "m5");
    const [fromA, fromB] = [
      await a.how("archive", { id: 3 }, "m6"),
      await b.how("archive", { id: 3 }, "m6"),
    ];
    expect([flat(fromA).includes("tea"), flat(fromB).includes("jam")]).toEqual([true, true]);
    // The same message id on both sides, m4 and m5 crossed: each runs it as new.
    expect(await b.how("save", { text: "tea" }, "m4")).toContain(`"id":4`);
  });
});
