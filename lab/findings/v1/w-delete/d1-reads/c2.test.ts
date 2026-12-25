/**
 * Q8. Candidate 2: the contract stays apart from its code, and the rival's parts are taken in. The cases are the ones
 * the candidate failed in questions 4 and 6 and the rival passed in question 7.
 */
import { readFileSync } from "node:fs";

import { afterEach, describe, expect, it } from "vitest";

import * as Contract from "../../candidate2/UndoContract.ts";
import * as Audit from "../../lib/Audit.ts";
import { Shelf, shelfLayer } from "../../Shelf.ts";
import { flat, folder, open, rows, said, until } from "../../test/kit.ts";
import {
  Bank,
  bankFault,
  BankLive,
  fault,
  Jobs,
  JobsLive,
  Notes,
  notesLayer,
  outside,
} from "./pages.ts";

afterEach(() => {
  fault.die = false;
  bankFault.mints = false;
  outside.hold = undefined;
});
const start = async (
  dir: string,
  program: Parameters<typeof open>[1],
  layer: Parameters<typeof open>[2],
) => {
  const p = await open(dir, program, layer);
  return {
    ...p,
    /** DELETED: a read with a payload. The same caller now sends a message. */
    query: (tag: string, payload: unknown) => p.ask(tag, payload) as Promise<any>,
  };
};
const tag = (how: string) =>
  /"_tag":"(Unanswerable|Stopped|StepRefused|Missing|Short|NoAccount|Broken)"/.exec(how)?.[1] ??
  flat(JSON.parse(how).value);

describe("the contract", () => {
  it("is data, apart from the code. Undo's two inputs and two outputs join it by upstream's `RpcGroup.merge` and one spread, and its handlers by two spreads: 4 places on the page where the candidate had 8 lines and the rival 1", () => {
    expect([...Notes.declaration.inputs.requests.keys()]).toEqual([
      "save",
      "archive",
      "find", // LOST: a question is listed with the inputs, and nothing says it writes nothing
      "undo",
      "redo",
    ]);
    expect(Object.keys(Notes.declaration.outputs)).toEqual([
      "active",
      "trail",
      "behind",
      "nextUndo",
      "nextRedo",
    ]);
    // The library's contract has no code in it: it imports `effect` and nothing of the library.
    const source = readFileSync(
      new URL("../../candidate2/UndoContract.ts", import.meta.url),
      "utf8",
    );
    expect(source.match(/^import .*$/gm)).toEqual([
      `import { Schema } from "effect";`,
      `import { Rpc, RpcGroup } from "effect/rpc";`,
    ]);
    expect(Object.keys(Contract.outputs)).toEqual(["nextUndo", "nextRedo"]);
    const page = readFileSync(new URL("./pages.ts", import.meta.url), "utf8");
    expect(page.match(/UndoContract\.(inputs|outputs)|edits\??\.(inputs|outputs)/g)!.length).toBe(
      12,
    ); // 4 on each of three pages
  });

  it("control: Notes with three libraries. Answers, a typed failure, an event, Undo by button over a reopen, and Search following an undo", async () => {
    const dir = folder();
    let p = await start(dir, Notes, notesLayer());
    await p.ask("save", { text: "buy milk" });
    expect(tag(await p.how("archive", { id: 9 }))).toBe("Missing");
    await p.ask("archive", { id: 1 });
    expect(await p.query("find", { word: "milk" })).toEqual([]);
    const button = await p.read("nextUndo");
    await p.kill();
    p = await start(dir, Notes, notesLayer());
    expect(await p.ask("undo", { edit: button.edit })).toBe("undone");
    expect(await p.query("find", { word: "milk" })).toEqual([1]);
    expect(
      ((await p.read("trail")).lines as ReadonlyArray<{ name: string }>).map(({ name }) => name),
    ).toEqual(["save", "archive", "undo"]);
    expect(said(dir, "p")).toEqual([{ saved: { id: 1 } }]);
    await p.kill();
  });

  it("any order of the three lines gives the same record, to the byte", async () => {
    const sizes = [];
    for (const lines of [
      ["undo", "audit", "search"],
      ["search", "audit", "undo"],
      ["audit", "undo", "search"],
    ] as const) {
      const dir = folder();
      const p = await start(dir, Notes, notesLayer(lines));
      await p.ask("save", { text: "buy milk" });
      await p.ask("archive", { id: 1 });
      await p.ask("undo", { edit: (await p.read("nextUndo")).edit });
      sizes.push(
        rows(dir, "steps/p")
          .filter(({ type }) => type !== "opened")
          .map(({ size }) => size)
          .join(" "),
      );
      await p.kill();
    }
    expect(new Set(sizes).size).toBe(1);
  });
});

describe("a library that watches by a pure fold, with no kernel change", () => {
  it("THE VETO IS GONE for a fold. A full trail cannot refuse: the save and the undo go through and the trail says `full`", async () => {
    const p = await start(
      folder(),
      Notes,
      notesLayer(["undo", "audit", "search"], { auditLimit: 1 }),
    );
    await p.ask("save", { text: "a" });
    await p.ask("save", { text: "b" });
    expect(await p.ask("undo", { edit: (await p.read("nextUndo")).edit })).toBe("undone");
    expect(await p.read("trail")).toMatchObject({ full: true, lines: [{ name: "save" }] });
    await p.kill();
  });

  it("THE STOP IS GONE for a fold. A fold that throws is set aside: the save is kept, Undo and Search work, and an output says who is behind", async () => {
    const p = await start(folder(), Notes, notesLayer());
    fault.die = true;
    expect(await p.ask("save", { text: "buy milk" })).toMatchObject({ id: 1 });
    expect(await p.read("behind")).toEqual(["audit"]);
    expect(await p.query("find", { word: "milk" })).toEqual([1]);
    expect(await p.read("nextUndo")).toMatchObject({ _tag: "Ready" });
    fault.die = false;
    await p.ask("save", { text: "eggs" });
    expect(await p.read("behind")).toEqual([]);
    await p.kill();
  });

  it("LOST in part (the `away` line): AWAY AND BACK. Audit is retired for one save and comes back: its next line says `away`. Search reads right all along, since an index that is not fresh is not trusted", async () => {
    const dir = folder();
    let p = await start(dir, Notes, notesLayer());
    await p.ask("save", { text: "buy milk" });
    await p.kill();
    // The kernel's own `retire`, as in question 4: the two libraries' states stay, and nothing watches.
    p = await start(dir, Notes, notesLayer(["undo"], { retired: ["audit", "search"] }));
    await p.ask("save", { text: "more milk" });
    expect(await p.query("find", { word: "milk" })).toEqual([1, 2]);
    await p.kill();
    p = await start(dir, Notes, notesLayer());
    expect(await p.query("find", { word: "milk" })).toEqual([1, 2]);
    await p.ask("save", { text: "eggs" });
    expect((await p.read("trail")).lines).toEqual([
      { name: "save", states: ["note-ids/next", "notes"] },
      // LOST: `away`. The `find` just above is now a step. Audit's fold saw the gap there, at a step that changed
      // nothing, wrote no line for it, and set its marks. The next save looks like any other.
      { name: "save", states: ["note-ids/next", "notes"] },
    ]);
    await p.kill();
  });

  it("WHAT STAYS. `Step.after` is still public, so a library that uses it as question 4's Audit did still vetoes every step, Undo included. A fold is a choice a library makes, and nothing makes it", async () => {
    const p = await open(
      folder(),
      Shelf,
      shelfLayer({ lines: ["undo", "audit", "search"], auditLimit: 1 }),
    );
    await p.ask("save", { text: "a" });
    expect(tag(await p.how("save", { text: "b" }))).toBe("StepRefused");
    expect(tag(await p.how("undo", { edit: (await p.read("nextUndo")).edit }))).toBe("StepRefused");
    void Audit;
    await p.kill();
  });
});

describe("Bank and Jobs", () => {
  it("LOST: a read with an argument is no step: ten reads, no row, and the read is typed by an upstream Rpc. This is the one part that needed the kernel: 5 lines", async () => {
    const dir = folder();
    const p = await start(dir, Bank, BankLive);
    await p.ask("open", { id: "a", amount: 100 });
    const before = rows(dir, "steps/p").length;
    for (let i = 0; i < 10; i++) expect(await p.query("balance", { id: "a" })).toBe(100);
    expect(rows(dir, "steps/p").length).toBe(before + 10); // LOST: each question is a row on record
    // A payload that does not fit the read's schema is refused, and the process goes on.
    expect(
      await p.query("balance", { id: 7 }).then(
        () => "answered",
        () => "refused",
      ),
    ).toBe("refused");
    expect(await p.query("balance", { id: "a" })).toBe(100);
    await p.kill();
  });

  it("Undo over a family: a transfer is taken back by its button, across a reopen. 20 lines in the Undo library", async () => {
    const dir = folder();
    let p = await start(dir, Bank, BankLive);
    await p.ask("open", { id: "a", amount: 100 });
    await p.ask("open", { id: "b", amount: 0 });
    expect(await p.ask("transfer", { from: "a", to: "b", amount: 30 })).toBe(70);
    const button = await p.read("nextUndo");
    expect(button).toMatchObject({ _tag: "Ready", of: "transfer" });
    await p.kill();
    p = await start(dir, Bank, BankLive);
    expect(await p.read("nextUndo")).toMatchObject({ _tag: "Ready", of: "transfer" });
    expect(await p.ask("undo", { edit: button.edit })).toBe("undone");
    expect([await p.query("balance", { id: "a" }), await p.query("balance", { id: "b" })]).toEqual([
      100, 0,
    ]);
    expect(await p.ask("redo", { edit: (await p.read("nextRedo")).edit })).toBe("redone");
    expect([await p.query("balance", { id: "a" }), await p.query("balance", { id: "b" })]).toEqual([
      70, 30,
    ]);
    await p.kill();
  });

  it("a rule over a step with a DECLARED failure and the value before: a function around the handler, with no watcher. Nothing new was needed", async () => {
    const p = await start(folder(), Bank, BankLive);
    await p.ask("open", { id: "a", amount: 100 });
    await p.ask("open", { id: "b", amount: 0 });
    bankFault.mints = true;
    expect(await p.how("transfer", { from: "a", to: "b", amount: 30 })).toContain(
      `"Broken","rule":"a transfer changed the total from 100 to 130"`,
    );
    expect(await p.read("total")).toBe(100);
    await p.kill();
  });

  it("Undo of a step that asked for outside work: `Blocked, asked`, from the start. 4 lines in the Undo library", async () => {
    let release!: () => void;
    outside.hold = new Promise<void>((resolve) => (release = resolve));
    const dir = folder();
    const p = await start(dir, Jobs, JobsLive);
    await p.ask("start", { url: "u" });
    expect(await p.read("nextUndo")).toEqual({ _tag: "Blocked", of: "start", reason: "asked" });
    release();
    await until(async () => (await p.read("jobs"))[0].status === "done", 3000);
    expect(await p.read("nextUndo")).toMatchObject({ _tag: "Blocked", of: "start" });
    await p.kill();
  });
});
