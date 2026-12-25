/**
 * The third design (`Pact`), against the six points. The cases named "control" are the rival's own
 * (`../test/rival.test.ts`), run unchanged in substance. The rest are new.
 */
import { readFileSync } from "node:fs";

import { Schema } from "effect";
import { afterEach, describe, expect, it } from "vitest";

import { flat, folder, open, rows, said } from "../test/kit.ts";
import type * as Contract from "./Contract.ts";
import * as ContractOf from "./Contract.ts";
import * as C from "./contracts.ts";
import { audit, fault as auditFault, search, undo } from "./libs.ts";
import * as Pact from "./Pact.ts";
import { bank, bankFault, fault, notes, notesIn, notesNewestFirst } from "./pages.ts";

afterEach(() => {
  fault.kind = "mended";
  auditFault.die = false;
  bankFault.mints = false;
});
const start = async (dir: string, machine: Pact.Program, id = "p") => {
  const p = await open(dir, machine, machine.layer, id);
  return {
    ...p,
    out: async (output: string, argument?: unknown) =>
      machine.read(await p.read("model"), output, argument) as any,
    model: () => p.read("model") as Promise<any>,
  };
};
type P = Awaited<ReturnType<typeof start>>;
const texts = async (p: P) =>
  ((await p.out("active")) as ReadonlyArray<{ text: string }>).map(({ text }) => text).join(",");
const ended = (how: string) =>
  /"_tag":"(Unanswerable|EmptyNote|Missing|Short|NoAccount|Broken|TrailFull)"/.exec(how)?.[1] ??
  flat(JSON.parse(how).value);

describe("1. the author's page", () => {
  it("control: answers, a typed failure, events, Undo and Redo by button across a reopen, a lost answer sent again", async () => {
    const dir = folder();
    const machine = notes();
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

  it("counts: the page has no cast and no payload typed by hand", () => {
    const page = readFileSync(new URL("./pages.ts", import.meta.url), "utf8");
    const from = page.indexOf("export const notes =");
    const body = page.slice(from, page.indexOf("/** A second program"));
    expect(body.match(/\bas\b(?! const)/g)).toBeNull();
    expect(body.match(/\}: \{/g)?.length).toBe(1); // the page's own options, no payload
    expect(body.match(/\.use\(/g)?.length).toBe(3); // one line for each library
  });
});

describe("2. the contract", () => {
  it("a caller imports it with no code: the two files import `effect` and each other, and nothing else", () => {
    for (const file of ["./contracts.ts", "./Contract.ts"]) {
      const source = readFileSync(new URL(file, import.meta.url), "utf8");
      const imports = [...source.matchAll(/from "([^"]+)"/g)].map((match) => match[1]);
      expect(imports.filter((name) => name !== "effect" && name !== "./Contract.ts")).toEqual([]);
    }
    expect(Object.keys(C.Notes.inputs)).toEqual(["save", "archive", "pin", "undo", "redo"]);
    expect(Object.keys(C.Notes.outputs).toSorted()).toEqual([
      "active",
      "find",
      "nextRedo",
      "nextUndo",
      "trail",
    ]);
    // A caller's payload and answer are typed from the contract alone.
    const payload: Contract.PayloadOf<typeof C.Notes, "pin"> = { id: 1, pinned: true };
    // @ts-expect-error a payload the contract does not allow
    const bad: Contract.PayloadOf<typeof C.Notes, "pin"> = { id: "1", pinned: true };
    expect([payload, bad].length).toBe(2);
  });

  it("a second program, with another model, satisfies it: the same messages give the same answers, reads and events", async () => {
    const seen = [];
    for (const machine of [notes(), notesNewestFirst()]) {
      expect(machine.contract).toBe(C.Notes);
      const dir = folder();
      const p = await start(dir, machine);
      const answers = [
        await p.ask("save", { text: "buy milk" }),
        await p.ask("save", { text: "eggs" }),
        ended(await p.how("save", { text: "" })),
        await p.ask("pin", { id: 2, pinned: true }),
        await p.ask("archive", { id: 1 }),
        ended(await p.how("archive", { id: 1 })),
        await p.ask("undo", { edit: (await p.out("nextUndo")).edit }),
      ];
      seen.push({
        answers,
        active: await p.out("active"),
        find: await p.out("find", "milk"),
        said: said(dir, "p"),
      });
      await p.kill();
    }
    expect(seen[1]).toEqual(seen[0]);
    expect(seen[0]!.find).toEqual([1]);
  });

  it("a program that does not match its contract is refused when it is made, by name", () => {
    const own = notes().handlers;
    const make = (lines: ReadonlyArray<any>, contract: Contract.Contract) =>
      Pact.assemble(
        "notes",
        contract,
        { notes: C.List, next: Schema.Int },
        () => ({ notes: [], next: 1 }),
        lines,
        own,
      );
    expect(() => make([], C.Notes)).toThrow(/declares "undo" in inputs, and nothing handles it/);
    expect(() => make([audit()], C.NotesOwn)).toThrow(
      /"audit" adds "trail" to outputs, and the contract does not declare it/,
    );
    expect(() => notesIn(["audit", "audit"])).toThrow(/twice|one key/);
  });
});

describe("3. composition", () => {
  const moves = async (machine: Pact.Program, dir = folder()) => {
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
  it("control: any order of the three lines gives the same record, and the typed page gives it too", async () => {
    const seen = [await moves(notes())];
    for (const lines of [
      ["undo", "audit", "search"],
      ["search", "audit", "undo"],
      ["audit", "undo", "search"],
    ] as const)
      seen.push(await moves(notesIn(lines)));
    for (const one of seen) expect(one).toEqual(seen[0]);
    expect(seen[0]).toMatchObject({ hidden: [], found: [1], trail: "save,archive,undo" });
  });

  it("a full trail cannot refuse a step. With `strict`, the page reads the typed slice and refuses, with a failure the contract declares", async () => {
    let p = await start(folder(), notes({ auditLimit: 1 }));
    await p.ask("save", { text: "a" });
    await p.ask("save", { text: "b" });
    expect(await p.ask("undo", { edit: (await p.out("nextUndo")).edit })).toBe("undone");
    expect((await p.model()).audit).toMatchObject({ full: true, lines: [{ name: "save" }] });
    await p.kill();
    p = await start(folder(), notes({ auditLimit: 1, strict: true }));
    await p.ask("save", { text: "a" });
    await p.ask("save", { text: "b" });
    expect(ended(await p.how("save", { text: "c" }))).toBe("TrailFull");
    expect(await texts(p)).toBe("a,b");
    await p.kill();
  });

  it("control: a fold that throws is set aside, the save is kept, and when mended the library says how many steps it missed", async () => {
    const machine = notes();
    const p = await start(folder(), machine);
    auditFault.die = true;
    expect(await p.ask("save", { text: "buy milk" })).toMatchObject({ id: 1 });
    expect(machine.behind(await p.model())).toEqual(["audit"]);
    expect(await p.out("find", "milk")).toEqual([1]);
    expect(await p.out("nextUndo")).toMatchObject({ _tag: "Ready" });
    auditFault.die = false;
    await p.ask("save", { text: "eggs" });
    expect(machine.behind(await p.model())).toEqual([]);
    expect(await p.out("trail")).toEqual([{ name: "save", keys: ["next", "notes"], missed: 1 }]);
    await p.kill();
  });

  it("control: away and back. Taken out without a word it is refused at open. Retired, the rest goes on. Back, Audit says it missed a step", async () => {
    const dir = folder();
    let p = await start(dir, notesIn(["undo", "audit", "search"]));
    await p.ask("save", { text: "buy milk" });
    await p.kill();
    expect(await start(dir, notesIn(["undo", "search"])).then(() => "opened", flat)).toContain(
      `Expected no excess property at [\\"audit\\"]`,
    );
    p = await start(dir, notesIn(["undo", "search"], ["audit"]));
    await p.ask("save", { text: "more milk" });
    await p.kill();
    p = await start(dir, notes());
    await p.ask("save", { text: "eggs" });
    expect(await p.out("trail")).toEqual([
      { name: "save", keys: ["next", "notes"] },
      { name: "save", keys: ["next", "notes"], missed: 1 },
    ]);
    expect(await p.out("find", "milk")).toEqual([1, 2]);
    await p.kill();
  });
});

describe("4. correctness, by the compiler", () => {
  it("six mistakes do not compile. Each line below is an error, and `tsc` fails if one of them stops being one", () => {
    const base = () =>
      Pact.program("notes", C.NotesOwn).model({ notes: C.List, next: Schema.Int }, () => ({
        notes: [],
        next: 1,
      }));
    const missing = () => Pact.fail(new C.Missing({ id: 1 }));
    const good = { inputs: { archive: missing, pin: missing } };
    const save = () => Pact.fail(new C.EmptyNote());
    const wrong = [
      // An undeclared handler.
      () =>
        base().handlers({
          // @ts-expect-error `rename` is not in the contract
          inputs: { save, archive: good.inputs.archive, pin: good.inputs.pin, rename: save },
          outputs: { active: () => [] },
        }),
      // A missing handler.
      () =>
        base().handlers({
          // @ts-expect-error `pin` is in the contract and has no handler
          inputs: { save, archive: good.inputs.archive },
          outputs: { active: () => [] },
        }),
      // A write from a read.
      () =>
        base().handlers({
          inputs: { save, archive: good.inputs.archive, pin: good.inputs.pin },
          outputs: {
            active: (model) => {
              // @ts-expect-error the model is read only
              model.notes.push({ id: 1, text: "x", archived: false, pinned: false });
              // @ts-expect-error the model is read only
              model.next = 2;
              return model.notes;
            },
          },
        }),
      // An undeclared event, and a wrong answer.
      () =>
        base().handlers({
          inputs: {
            // @ts-expect-error `renamed` is no event of the contract
            save: (model) => ({ answer: model.notes[0]!, events: [["renamed", { id: 1 }]] }),
            // @ts-expect-error the answer is not a note
            archive: () => ({ answer: 1 }),
            pin: good.inputs.pin,
          },
          outputs: { active: () => [] },
        }),
      // A library on a page that lacks what it reads: Search on Bank.
      () =>
        Pact.program("bank", C.Bank)
          .model({ accounts: Schema.Record(Schema.String, Schema.Int) }, () => ({ accounts: {} }))
          // @ts-expect-error Bank has no `notes`
          .use(search<{ id: number }>({ id: (item) => item.id, text: () => "" })),
      // A handler that writes a library's slice.
      () =>
        Pact.program("notes", ContractOf.merge(C.NotesOwn, C.Audit))
          .model({ notes: C.List, next: Schema.Int }, () => ({ notes: [], next: 1 }))
          .use(audit())
          .handlers({
            inputs: {
              save: (model) => ({
                // @ts-expect-error `audit` is the library's to write
                model: { audit: { ...model.audit, full: false } },
                answer: model.notes[0]!,
              }),
              archive: good.inputs.archive,
              pin: good.inputs.pin,
            },
            outputs: { active: () => [] },
          }),
    ];
    expect(wrong.length).toBe(6);
  });
});

describe("5. recovery (control: the step function is the rival's)", () => {
  it.each(["value", "die"] as const)(
    "%s: the message fails, nothing is kept, the notebook stays open, and the same id gives the same answer after a reopen",
    async (kind) => {
      const dir = folder();
      const machine = notes();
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

describe("6. not only Notes", () => {
  it("control: Bank. A read with an argument is no step. A transfer over keyed state is taken back. The rule's failure is in the contract", async () => {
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
    expect(Object.keys(C.Bank.inputs.transfer)).toContain("error");
    expect(await p.out("total")).toBe(100);
    await p.kill();
  });
});

describe("where the third design loses", () => {
  it("SMALLEST COUNTEREXAMPLE 1. Two programs satisfy one contract and one read still differs: Audit's trail names the keys of the model", async () => {
    const trails = [];
    for (const machine of [notes(), notesNewestFirst()]) {
      const p = await start(folder(), machine);
      await p.ask("save", { text: "a" });
      trails.push(await p.out("trail"));
      await p.kill();
    }
    expect(trails[0]).toEqual([{ name: "save", keys: ["next", "notes"] }]);
    expect(trails[1]).toEqual([{ name: "save", keys: ["notes"] }]);
  });

  it("SMALLEST COUNTEREXAMPLE 2. An adopted library is not checked against the contract by the compiler: a contract that narrows Undo's answer compiles, and the undo fails at run time, keeping nothing", async () => {
    const narrow = ContractOf.merge(
      C.NotesOwn,
      ContractOf.make({
        inputs: {
          ...C.Undo.inputs,
          undo: { ...C.Undo.inputs.undo, success: Schema.Literals(["ok"]) },
        },
        outputs: C.Undo.outputs,
      }),
    );
    const whole = notes();
    const machine = Pact.assemble(
      "notes",
      narrow,
      { notes: C.List, next: Schema.Int },
      () => ({ notes: [], next: 1 }),
      [undo(["notes"])],
      { inputs: whole.handlers.inputs, outputs: whole.handlers.outputs },
    );
    const p = await start(folder(), machine);
    await p.ask("save", { text: "a" });
    expect(ended(await p.how("undo", { edit: (await p.out("nextUndo")).edit }))).toBe(
      "Unanswerable",
    );
    expect(await texts(p)).toBe("a");
    await p.kill();
  });

  it("SMALLEST COUNTEREXAMPLE 3. The names given to `adopt` are trusted by the types: a wrong list compiles, and is refused when the program is made", () => {
    const lying = Pact.adopt(
      { ...undo(["notes"]).use, key: "edits" },
      { inputs: ["undo"], outputs: [] },
    );
    expect(() =>
      Pact.program("notes", C.NotesOwn)
        .model({ notes: C.List, next: Schema.Int }, () => ({ notes: [], next: 1 }))
        .use(lying)
        .handlers({ inputs: notes().handlers.inputs as never, outputs: { active: () => [] } }),
    ).toThrow(/"edits" adds "undo" to inputs, and the contract does not declare it/);
  });
});
