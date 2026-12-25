/**
 * Experiment 1. The same trace on candidate 2: fixed fabsh lines drive Notes, the code is replaced by a second code for
 * the same contract over the SAME RECORD, a reply is lost, the copy is reopened, and the line is sent again.
 */
import { describe, expect, it } from "vitest";

import { read } from "../../replace/caller.ts";
import { Notes, notesLayer } from "../candidate2/pages.ts";
import { flat, folder, opened, rows, short, type Started, start, tryStart } from "./kit.ts";
import { type How, secondLayer } from "./notes2.ts";

/** The caller. These lines, in this order, in every run. The message id of a line is its place, so a line sent again is the same message. */
const lines = [
  `@mine save --text "the total is wrong in src/cart.ts"`,
  `@mine save --text "buy milk"`,
  "@mine archive --id 1",
  "@mine undo", // candidate 2's `undo` wants `--edit`, which only a read of `nextUndo` gives. See below.
] as const;
const send = async (p: Started, at: number, more: object = {}) => {
  const line = read(lines[at]!);
  if (line.kind !== "input") throw new Error("not an input");
  return p.how(line.input, { ...line.data, ...more }, `line-${at}`);
};
const answer = (how: string) => {
  const exit = JSON.parse(how);
  return exit._tag === "Success" ? flat(exit.value) : `FAILED ${short(exit.cause)}`;
};

/** Runs the trace. The code is replaced after the archive, whose reply is lost. */
const trace = async (second: How | undefined) => {
  const dir = folder();
  let p = await start(dir, Notes, notesLayer());
  await send(p, 0);
  await send(p, 1);
  await send(p, 2); // the reply is lost: the caller never looks at it
  const button = await p.read("nextUndo"); // the page holds this button over the swap
  await p.kill();
  const next = await tryStart(
    dir,
    Notes,
    second === undefined ? notesLayer() : secondLayer(second),
  );
  if (typeof next === "string") return { open: next };
  p = opened(next);
  const again = answer(await send(p, 2)); // the lost line, sent again
  const steps = rows(dir, "steps/p").filter(({ type }) => type === "step").length;
  const find = flat(await p.query("find", { word: "total" }));
  const undo = answer(await send(p, 3, { edit: button.edit }));
  const out = {
    open: "opened",
    again,
    steps,
    find,
    undo,
    active: flat(
      ((await p.tryRead("active")) as ReadonlyArray<{ id: number }>).map?.(({ id }) => id),
    ),
    findAfter: flat(await p.query("find", { word: "total" })),
    trail: flat(
      ((await p.read("trail")).lines as ReadonlyArray<{ name: string; states: unknown }>).map(
        ({ name, states }) => `${name}:${flat(states)}`,
      ),
    ),
    more: answer(await p.how("save", { text: "third" }, "line-more")),
  };
  await p.kill();
  return out;
};

describe("experiment 1: the same trace, the code replaced over the same record", () => {
  it("control: no replacement. The lost line sent again gives the first answer and no new step, and the held button undoes", async () => {
    expect(await trace(undefined)).toMatchInlineSnapshot(`
      {
        "active": "[1,2]",
        "again": "{"id":1,"text":"the total is wrong in src/cart.ts","archived":true}",
        "find": "[]",
        "findAfter": "[1]",
        "more": "{"id":3,"text":"third","archived":false}",
        "open": "opened",
        "steps": 3,
        "trail": "["save:[\\"note-ids/next\\",\\"notes\\"]","save:[\\"note-ids/next\\",\\"notes\\"]","archive:[\\"notes\\"]","undo:[\\"edits/log\\",\\"notes\\"]"]",
        "undo": ""undone"",
      }
    `);
  });
  it("the caller's old line `@mine undo` does not fit candidate 2: `undo` needs the `edit` of a button, and only a read gives it", async () => {
    const p = await start(folder(), Notes, notesLayer());
    await send(p, 0);
    const how = answer(await send(p, 3));
    // A defect, not a typed failure: the caller gets no word it can act on.
    expect(how).toContain(`"_tag":"Die"`);
    expect(how).toContain(`"_tag":"Composite"`); // a schema issue: the payload has no `edit`
    await p.kill();
  });
  it("the second code says nothing of what the first one saved: refused at open, and the refusal names each thing", async () => {
    expect(await trace({ notes: "silent", undo: "silent", folds: "silent" }))
      .toMatchInlineSnapshot(`
      {
        "open": "REFUSED {"_tag":"NotOpened","process":"p","problems":["no state is named \\"notes\\", and one is saved. Renamed? Write renamedFrom: [\\"notes\\"] in the options of \\"book\\". Gone on purpose? Write yield* State.retire(\\"notes\\") in the program","Fold.make(\\"audit\\") is not",
      }
    `);
  });
  it("the second code retires `notes` and every library: it opens, and the caller's notes are gone without a word", async () => {
    expect(await trace({ notes: "retire", undo: "retire", folds: "retire" }))
      .toMatchInlineSnapshot(`
      {
        "active": "[]",
        "again": "{"id":1,"text":"the total is wrong in src/cart.ts","archived":true}",
        "find": "[]",
        "findAfter": "[]",
        "more": "{"id":3,"text":"third","archived":false}",
        "open": "opened",
        "steps": 3,
        "trail": "[]",
        "undo": ""blocked"",
      }
    `);
  });
  it("the second code migrates `notes` into its own state and retires the libraries: the notes are kept, the held button is dead", async () => {
    expect(await trace({ notes: "migrate", undo: "retire", folds: "retire" }))
      .toMatchInlineSnapshot(`
      {
        "active": "[2]",
        "again": "{"id":1,"text":"the total is wrong in src/cart.ts","archived":true}",
        "find": "[]",
        "findAfter": "[]",
        "more": "{"id":3,"text":"third","archived":false}",
        "open": "opened",
        "steps": 3,
        "trail": "[]",
        "undo": ""blocked"",
      }
    `);
  });
  it("the second code migrates `notes` and keeps the three libraries over its own state: what the old history and the old folds do", async () => {
    expect(await trace({ notes: "migrate", undo: "keep", folds: "keep" })).toMatchInlineSnapshot(`
      {
        "active": "[2]",
        "again": "{"id":1,"text":"the total is wrong in src/cart.ts","archived":true}",
        "find": "[]",
        "findAfter": "[]",
        "more": "{"id":3,"text":"third","archived":false}",
        "open": "opened",
        "steps": 3,
        "trail": "["save:[\\"note-ids/next\\",\\"notes\\"]","save:[\\"note-ids/next\\",\\"notes\\"]","archive:[\\"notes\\"]"]",
        "undo": ""changed"",
      }
    `);
  });
  it("the second code migrates `notes`, keeps Undo and retires the folds", async () => {
    expect(await trace({ notes: "migrate", undo: "keep", folds: "retire" })).toMatchInlineSnapshot(`
      {
        "active": "[2]",
        "again": "{"id":1,"text":"the total is wrong in src/cart.ts","archived":true}",
        "find": "[]",
        "findAfter": "[]",
        "more": "{"id":3,"text":"third","archived":false}",
        "open": "opened",
        "steps": 3,
        "trail": "[]",
        "undo": ""changed"",
      }
    `);
  });
  it("repetition: the second code opened twice more moves nothing again, and every old line still gives its first answer", async () => {
    const dir = folder();
    let p = await start(dir, Notes, notesLayer());
    const first = [answer(await send(p, 0)), answer(await send(p, 1)), answer(await send(p, 2))];
    await p.kill();
    const how = { notes: "migrate", undo: "keep", folds: "keep" } as const;
    const sizes = [];
    for (let round = 0; round < 3; round++) {
      p = await start(dir, Notes, secondLayer(how));
      expect([
        answer(await send(p, 0)),
        answer(await send(p, 1)),
        answer(await send(p, 2)),
      ]).toEqual(first);
      sizes.push(rows(dir, "steps/p").filter(({ type }) => type === "step").length);
      await p.kill();
    }
    expect(sizes).toEqual([3, 3, 3]);
  });
  it("and back again: the first code cannot open what the second one left", async () => {
    const dir = folder();
    let p = await start(dir, Notes, notesLayer());
    await send(p, 0);
    await p.kill();
    p = await start(dir, Notes, secondLayer({ notes: "migrate", undo: "keep", folds: "keep" }));
    await send(p, 1);
    await p.kill();
    const back = await tryStart(dir, Notes, notesLayer());
    expect(typeof back === "string" ? back : "opened").toMatchInlineSnapshot(
      `"REFUSED {"_tag":"NotOpened","process":"p","problems":["\\"notes\\" is an old name of \\"book\\", so no other state can have it","no state is named \\"book\\", and one is saved (its old names: notes). Renamed? Write renamedFrom: [\\"book\\"] in the options of \\"notes\\". Gone o"`,
    );
    if (typeof back !== "string") await back.kill();
  });
});
