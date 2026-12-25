/**
 * Experiment 2. Can a fabsh caller say a read with a payload? The lines are given to the PRODUCT's reader, unchanged
 * (`kalfa/fabsh/src/index.ts`, `read(source, "prompt")`), and then to candidate 2's Notes by hand.
 */
import { describe, expect, it } from "vitest";

import { read } from "../../../../kalfa/fabsh/src/index.ts";
import { Notes, notesLayer } from "../candidate2/pages.ts";
import { flat, folder, rows, start } from "./kit.ts";

/** What the product's reader makes of one line: its nodes by kind, or its faults. */
const reads = (line: string) => {
  const { faults, nodes } = read(line, "prompt") as {
    readonly faults: ReadonlyArray<{ code: string; expected?: string }>;
    readonly nodes: ReadonlyArray<{ _tag: string }>;
  };
  return faults.length > 0
    ? `FAULT ${faults.map(({ code, expected }) => `${code}${expected === undefined ? "" : ` (expected ${expected})`}`).join(", ")}`
    : nodes.map(({ _tag }) => _tag).join(", ");
};

describe("experiment 2: a read from fabsh", () => {
  it("the product's reader on each way a caller might write `find(word)`", () => {
    expect(
      Object.fromEntries(
        [
          // The control: lines the grammar has.
          `@mine save --text "buy milk"`,
          "@mine: saved -> @today.heard { id: id }",
          // 1. As a typed input. It reads, and it is an input: nothing in the line says "read".
          "@mine find --word milk",
          // 2. As an output by a dot, alone, and with a payload.
          "@mine.active",
          "@mine.find --word milk",
          // 3. An output in an edge's fields, with no payload and with one.
          "@tree: scanned -> @today.look { notes: @mine.active }",
          "@tree: scanned -> @today.look { hits: @mine.find }",
          "@tree: scanned -> @today.look { hits: @mine.find --word milk }",
          "@tree: scanned -> @today.look { hits: @mine.find { word: milk } }",
          // 4. The answer of an input, named, or sent on.
          "@mine find --word milk as hits",
          "@mine find --word milk -> @today.heard { hits: hits }",
          // 5. The button: a read whose answer is the next line's field.
          "@mine undo --edit @mine.nextUndo",
          "@mine undo",
        ].map((line) => [line, reads(line)]),
      ),
    ).toMatchInlineSnapshot(`
      {
        "@mine find --word milk": "input",
        "@mine find --word milk -> @today.heard { hits: hits }": "FAULT trailing-text (expected end of line)",
        "@mine find --word milk as hits": "FAULT trailing-text (expected end of line)",
        "@mine save --text "buy milk"": "input",
        "@mine undo": "input",
        "@mine undo --edit @mine.nextUndo": "FAULT name (expected value)",
        "@mine.active": "FAULT name (expected actor)",
        "@mine.find --word milk": "FAULT name (expected actor)",
        "@mine: saved -> @today.heard { id: id }": "edge",
        "@tree: scanned -> @today.look { hits: @mine.find --word milk }": "FAULT name (expected field)",
        "@tree: scanned -> @today.look { hits: @mine.find { word: milk } }": "FAULT name (expected field)",
        "@tree: scanned -> @today.look { hits: @mine.find }": "FAULT name (expected field)",
        "@tree: scanned -> @today.look { notes: @mine.active }": "FAULT name (expected field)",
      }
    `);
  });

  it("so `@mine find --word milk` is an input to the reader. Sent as one to candidate 2 it is no input of the contract; only the host's read answers it, and that leaves nothing on record", async () => {
    const dir = folder();
    const p = await start(dir, Notes, notesLayer());
    await p.ask("save", { text: "buy milk" });
    const before = rows(dir, "steps/p").length;
    expect((await p.how("find", { word: "milk" })).slice(0, 60)).toMatchInlineSnapshot(
      `"{"_id":"Exit","_tag":"Failure","cause":{"_id":"Cause","reaso"`,
    );
    expect(flat(await p.query("find", { word: "milk" }))).toBe("[1]");
    expect(rows(dir, "steps/p").length - before).toBe(0);
    // The host can tell the two apart from the declaration alone: the names of inputs and reads do not overlap here.
    const inputs = [...Notes.declaration.inputs.requests.keys()];
    const readNames = [...Notes.declaration.reads!.requests.keys()];
    expect(inputs.filter((name) => readNames.includes(name))).toEqual([]);
    await p.kill();
  });
});
