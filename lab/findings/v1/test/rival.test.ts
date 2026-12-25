/**
 * Q7. The rival (`../rival/`): one model, pure steps, libraries as slices and folds. The tests of questions 1, 2, 3, 4
 * and 6 are run on it, each named for the candidate's result that it is set against. The last test measures both.
 */
import { afterEach, describe, expect, it } from "vitest";

import { Notes as Candidate, NotesLive } from "../Notes.ts";
import type { Machine } from "../rival/Machine.ts";
import { fault as audit } from "../rival/Others.ts";
import { bank, bankFault, fault, jobs, notes, outside } from "../rival/pages.ts";
import { flat, folder, open, rows, said, until } from "./kit.ts";

afterEach(() => {
  fault.kind = "mended";
  audit.die = false;
  bankFault.mints = false;
  Object.assign(outside, { size: 100, fails: false, hold: undefined });
  outside.runs.length = 0;
});
const start = async (dir: string, machine: Machine, id = "p") => {
  const p = await open(dir, machine, machine.layer, id);
  return {
    ...p,
    /** Reads an output, with its argument. A read is no step. */
    out: async (output: string, argument?: unknown) =>
      machine.read(await p.read("model"), output, argument) as any,
    model: () => p.read("model") as Promise<any>,
  };
};
const texts = async (p: Awaited<ReturnType<typeof start>>) =>
  ((await p.out("active")) as ReadonlyArray<{ text: string }>).map(({ text }) => text).join(",");
const ended = (how: string) =>
  /"_tag":"(Unanswerable|Stopped|StepRefused|EmptyNote|Missing|Short|NoAccount|Broken)"/.exec(
    how,
  )?.[1] ?? flat(JSON.parse(how).value);

describe("against question 1: one complete Notes page", () => {
  it("the page is one object, and the three libraries add their inputs and outputs to its declaration themselves: one line each, where the candidate's author writes eight for Undo alone", () => {
    const machine = notes(["undo", "audit", "search"]);
    expect(Object.keys(machine.declaration.inputs)).toEqual([
      "save",
      "archive",
      "pin",
      "undo",
      "redo",
    ]);
    expect(Object.keys(machine.declaration.outputs).toSorted()).toEqual([
      "active",
      "find",
      "nextRedo",
      "nextUndo",
      "trail",
    ]);
    // Two libraries that add the same input are refused when the program is made, by name.
    expect(() => notes(["undo", "undo"])).toThrow(/declared twice|one key/);
  });

  it("answers, a typed failure, events, Undo and Redo by button across a reopen, and a lost answer sent again: all as the candidate", async () => {
    const dir = folder();
    const machine = notes(["undo"]);
    let p = await start(dir, machine);
    expect(await p.ask("save", { text: "buy milk" })).toMatchObject({ id: 1 });
    expect(ended(await p.how("save", { text: " " }))).toBe("EmptyNote");
    await p.ask("archive", { id: 1 });
    const button = await p.out("nextUndo");
    expect(button).toMatchObject({ _tag: "Ready", of: "archive" });
    expect(await p.ask("undo", { edit: button.edit }, "u1")).toBe("undone");
    await p.kill();
    p = await start(dir, machine);
    expect(await p.ask("undo", { edit: button.edit }, "u1")).toBe("undone");
    expect(await texts(p)).toBe("buy milk");
    expect(await p.ask("undo", { edit: button.edit }, "u2")).toBe("changed");
    expect(await p.ask("redo", { edit: (await p.out("nextRedo")).edit })).toBe("redone");
    expect(await texts(p)).toBe("");
    expect(said(dir, "p")).toEqual([{ saved: { id: 1 } }, { archived: { id: 1 } }]);
    await p.kill();
  });
});

describe("against question 2: an answer that cannot be saved", () => {
  it.each(["value", "die"] as const)(
    "%s: there is no strategy to choose. Nothing is written before the handler has ended and its answer was checked, so the message fails, nothing is kept, and the notebook stays open",
    async (kind) => {
      const dir = folder();
      const machine = notes(["undo"]);
      fault.kind = kind;
      let p = await start(dir, machine);
      await p.ask("save", { text: "a" }, "m1");
      expect(ended(await p.how("save", { text: "b" }, "m2"))).toBe("Unanswerable");
      expect(await texts(p)).toBe("a");
      expect(await p.ask("save", { text: "c" }, "m3")).toMatchObject({ id: 2 });
      await p.kill();
      fault.kind = "mended";
      p = await start(dir, machine);
      expect(ended(await p.how("save", { text: "b" }, "m2"))).toBe("Unanswerable");
      expect(await p.ask("save", { text: "b" }, "m4")).toMatchObject({ id: 3 });
      expect(await texts(p)).toBe("a,c,b");
      await p.kill();
    },
  );
});

describe("against question 3: the name of an edit", () => {
  it("a button of notebook A sent to notebook B, with the same text in both: `changed`", async () => {
    const dir = folder();
    const machine = notes(["undo"]);
    const [a, b] = [await start(dir, machine, "a"), await start(dir, machine, "b")];
    await a.ask("save", { text: "mine" });
    await b.ask("save", { text: "mine" });
    expect(await b.ask("undo", { edit: (await a.out("nextUndo")).edit })).toBe("changed");
    expect(await texts(b)).toBe("mine");
    await a.kill();
    await b.kill();
  });
});

describe("against question 4: three libraries", () => {
  const moves = async (machine: Machine, dir = folder()) => {
    const p = await start(dir, machine);
    await p.ask("save", { text: "buy milk" });
    await p.ask("archive", { id: 1 });
    const hidden = await p.out("find", "milk");
    await p.ask("undo", { edit: (await p.out("nextUndo")).edit });
    const result = {
      hidden,
      found: await p.out("find", "milk"),
      trail: ((await p.out("trail")) as ReadonlyArray<{ name: string }>)
        .map(({ name }) => name)
        .join(","),
      sizes: rows(dir, "steps/p")
        .filter(({ type }) => type !== "opened")
        .map(({ size }) => size)
        .join(" "),
    };
    await p.kill();
    return result;
  };

  it("any order of the three lines: the same record, byte for byte. Search follows an undo it knows nothing of", async () => {
    const seen = [];
    for (const lines of [
      ["undo", "audit", "search"],
      ["search", "audit", "undo"],
      ["audit", "undo", "search"],
    ] as const)
      seen.push(await moves(notes(lines)));
    for (const one of seen) expect(one).toEqual(seen[0]);
    expect(seen[0]).toMatchObject({ hidden: [], found: [1], trail: "save,archive,undo" });
  });

  it("THE CANDIDATE'S VETO IS GONE. A full trail cannot refuse a step: the save and the undo go through, and the slice says `full`. The author may read that and refuse, on the page", async () => {
    const p = await start(folder(), notes(["undo", "audit", "search"], { auditLimit: 1 }));
    await p.ask("save", { text: "a" });
    await p.ask("save", { text: "b" });
    expect(await p.ask("undo", { edit: (await p.out("nextUndo")).edit })).toBe("undone");
    expect((await p.model()).audit).toMatchObject({ full: true, lines: [{ name: "save" }] });
    await p.kill();
  });

  it("THE CANDIDATE'S STOP IS GONE. A fold that throws is set aside: the save is kept, Undo and Search work, and the model says which library is behind. When it is mended it says how many steps it missed", async () => {
    const machine = notes(["undo", "audit", "search"]);
    const p = await start(folder(), machine);
    audit.die = true;
    expect(await p.ask("save", { text: "buy milk" })).toMatchObject({ id: 1 });
    expect(machine.behind(await p.model())).toEqual(["audit"]);
    expect(await p.out("find", "milk")).toEqual([1]);
    expect(await p.out("nextUndo")).toMatchObject({ _tag: "Ready" });
    audit.die = false;
    await p.ask("save", { text: "eggs" });
    expect(machine.behind(await p.model())).toEqual([]);
    expect(await p.out("trail")).toEqual([{ name: "save", keys: ["next", "notes"], missed: 1 }]);
    await p.kill();
  });

  it("AWAY AND BACK. A library taken out without a word is refused at open. Retired, the rest goes on. Back, Audit says that it missed a step, and Search reads right. The candidate's Audit had a hole it could not see", async () => {
    const dir = folder();
    let p = await start(dir, notes(["undo", "audit", "search"]));
    await p.ask("save", { text: "buy milk" });
    await p.kill();
    expect(await start(dir, notes(["undo", "search"])).then(() => "opened", flat)).toContain(
      `Expected no excess property at [\\"audit\\"]`,
    );
    p = await start(dir, notes(["undo", "search"], { retired: ["audit"] }));
    await p.ask("save", { text: "more milk" });
    await p.kill();
    p = await start(dir, notes(["undo", "audit", "search"]));
    await p.ask("save", { text: "eggs" });
    expect(await p.out("trail")).toEqual([
      { name: "save", keys: ["next", "notes"] },
      { name: "save", keys: ["next", "notes"], missed: 1 },
    ]);
    expect(await p.out("find", "milk")).toEqual([1, 2]);
    await p.kill();
  });

  it("a library added to a program that has a record already starts from its empty slice", async () => {
    const dir = folder();
    let p = await start(dir, notes(["undo"]));
    await p.ask("save", { text: "buy milk" });
    await p.kill();
    p = await start(dir, notes(["undo", "search", "audit"]));
    expect(await p.out("find", "milk")).toEqual([1]);
    await p.ask("save", { text: "eggs" });
    expect(await p.out("trail")).toEqual([{ name: "save", keys: ["next", "notes"], missed: 1 }]);
    await p.kill();
  });
});

describe("against question 6: programs that are not Notes", () => {
  it("Bank. A read with an argument is no step: ten reads, no row. A transfer over keyed state is taken back by its button. The rule is a plain function around the handler, and its failure is declared", async () => {
    const dir = folder();
    const p = await start(dir, bank);
    await p.ask("open", { id: "a", amount: 100 });
    await p.ask("open", { id: "b", amount: 0 });
    expect(await p.ask("transfer", { from: "a", to: "b", amount: 30 })).toBe(70);
    const before = rows(dir, "steps/p").length;
    for (let i = 0; i < 10; i++) expect(await p.out("balance", "a")).toBe(70);
    expect(rows(dir, "steps/p").length).toBe(before);
    expect(await p.ask("undo", { edit: (await p.out("nextUndo")).edit })).toBe("undone");
    expect((await p.model()).accounts).toEqual({ a: 100, b: 0 });
    bankFault.mints = true;
    expect(ended(await p.how("transfer", { from: "a", to: "b", amount: 30 }))).toBe("Broken");
    expect(Object.keys(bank.declaration.inputs.transfer!)).toContain("error");
    expect(await p.out("total")).toBe(100);
    await p.kill();
  });

  it("Jobs. A step that asked for outside work cannot be taken back: `Blocked, asked`, from the start. The state and the ask stay together", async () => {
    const dir = folder();
    let release!: () => void;
    outside.hold = new Promise<void>((resolve) => (release = resolve));
    const p = await start(dir, jobs);
    expect(await p.ask("start", { url: "u" })).toBe(1);
    expect(await p.out("nextUndo")).toEqual({ _tag: "Blocked", of: "start", reason: "asked" });
    outside.hold = undefined;
    release();
    await until(async () => (await p.out("jobs"))[0].status === "done", 3000);
    expect(said(dir, "p")).toEqual([{ done: { id: 1, size: 100 } }]);
    await p.kill();
  });
});

describe("where the rival loses", () => {
  it("MEASURED. The whole model is read, marked and compared at every step. The time of one save, and its bytes on record, at 100 and at 1,000 notes, for both", async () => {
    const table: Record<string, { ms: number; bytes: number }> = {};
    for (const size of [100, 1000]) {
      for (const which of ["candidate", "rival"] as const) {
        const dir = folder();
        const machine = notes(["undo"]);
        const p =
          which === "candidate" ? await open(dir, Candidate, NotesLive) : await start(dir, machine);
        for (let i = 0; i < size; i++) await p.ask("save", { text: `note ${i}` });
        const before = rows(dir, "steps/p").length;
        const from = performance.now();
        for (let i = 0; i < 20; i++) await p.ask("save", { text: `more ${i}` });
        const ms = (performance.now() - from) / 20;
        const bytes =
          rows(dir, "steps/p")
            .slice(before)
            .reduce((sum, row) => sum + row.size, 0) / 20;
        table[`${which}, ${size}`] = { ms: Math.round(ms * 10) / 10, bytes: Math.round(bytes) };
        await p.kill();
      }
    }
    const { writeFileSync } = await import("node:fs");
    writeFileSync(
      new URL("../results/rival-cost.json", import.meta.url),
      `${JSON.stringify(table, null, 2)}\n`,
    );
    // The rival's bytes are in the candidate's range. Its time grows with the model.
    expect(table["rival, 1000"]!.bytes).toBeLessThan(table["candidate, 1000"]!.bytes * 3);
  }, 240000);
});
