/**
 * A held Undo across an upgrade. Two notes are saved, the first is archived, the Undo button is held, the program is
 * killed and opened with other code, and the held button is sent. Each case says what the button answered, what the
 * undo step wrote to the saved record, what the saved value of the state is after, and whether the record still opens.
 */
import { expect, it } from "vitest";

import { Notes, notesLayer } from "../../candidate2/pages.ts";
import { flat, folder, rows, short, start, tryStart } from "../../w-replace/kit.ts";
import { type Upgrade, upgraded } from "./upgraded.ts";

const answer = (how: string) => {
  const exit = JSON.parse(how);
  return exit._tag === "Success" ? String(exit.value) : `FAILED ${short(exit.cause)}`;
};
/** The steps of the record, from the file. */
const steps = (dir: string) => rows(dir, "steps/p").map(({ body }) => body);
/** What the last step wrote to the notes, under either name. */
const wrote = (dir: string) =>
  flat(
    (steps(dir).at(-1).changes as Array<any>)
      .filter(({ state }) => state === "notes" || state === "book")
      .map(({ patch, state }) => ({ state, ...patch })),
  );
const run = async (
  upgrade: Upgrade | "first code",
  more: "none" | "edit first" | "one note" = "none",
) => {
  const dir = folder();
  let p = await start(dir, Notes, notesLayer());
  await p.how("save", { text: "a" }, "m1");
  if (more !== "one note") await p.how("save", { text: "b" }, "m2");
  await p.how("archive", { id: 1 }, "m3");
  const button = await p.read("nextUndo"); // held over the upgrade
  await p.kill();
  const layer = () => (upgrade === "first code" ? notesLayer() : upgraded(upgrade));
  p = await start(dir, Notes, layer());
  const shown = flat(await p.tryRead("nextUndo")).replace(/"edit":"[^"]+"/, '"edit":"…"');
  if (more === "edit first") await p.how("save", { text: "c" }, "m3b");
  const undo = answer(await p.how("undo", { edit: button.edit }, "m4"));
  const written = wrote(dir);
  const count = steps(dir).length;
  const again = answer(await p.how("undo", { edit: button.edit }, "m4")); // the same message id
  const resendAddedSteps = steps(dir).length - count;
  await p.kill();
  const reopened = await tryStart(dir, Notes, layer()); // close and open again
  if (typeof reopened === "string") return { shown, undo, written, again, reopened };
  const active = flat(await reopened.tryRead("active"));
  const next = flat(await reopened.tryRead("nextUndo")).replace(/"edit":"[^"]+"/, '"edit":"…"');
  await reopened.kill();
  return { shown, undo, written, again, resendAddedSteps, active, next };
};
const note = (id: number, text: string) => `{"id":${id},"text":"${text}","archived":false}`;

it("control: no upgrade, the held button undoes", async () => {
  const seen = await run("first code");
  expect(seen).toMatchObject({ undo: "undone", again: "undone", resendAddedSteps: 0 });
  expect(seen.active).toBe(`[${note(1, "a")},${note(2, "b")}]`);
});
it("rename alone, library as it was: `changed`, nothing written", async () => {
  const seen = await run({ name: "book", undo: { renames: "none" } });
  expect(seen).toMatchObject({ undo: "changed", written: "[]", active: `[${note(2, "b")}]` });
  // The button is not only refused: the program shows no Undo at all. The history is still saved, under the old name.
  expect(seen.next).toBe('{"_tag":"Empty"}');
});
it("rename alone, mended: the held button undoes, and the record says `book`", async () => {
  const seen = await run({ name: "book" });
  expect(seen).toMatchObject({ undo: "undone", again: "undone", resendAddedSteps: 0 });
  expect(seen.written).toBe(
    '[{"state":"book","ops":[{"op":"replace","path":"/0/archived","value":false}]}]',
  );
  expect(seen.active).toBe(`[${note(1, "a")},${note(2, "b")}]`);
});
it("rename alone, mended, edits only and no marks carried: also undoes", async () => {
  expect(await run({ name: "book", undo: { renames: "acts" } })).toMatchObject({ undo: "undone" });
});

// The hard case: the layout changes.
const table = async (cases: ReadonlyArray<Upgrade>) => {
  const out: Record<string, unknown> = {};
  for (const one of cases)
    out[`${one.name} ${one.layout} ${flat(one.undo ?? {})}`] = await run(one);
  return out;
};
it("migration: what the held Undo does, on the saved record", async () => {
  expect(
    await table([
      { name: "notes", layout: "wrap" },
      { name: "notes", layout: "reverse" },
      { name: "book", layout: "wrap" },
      { name: "book", layout: "reverse" },
      { name: "book", layout: "wrap", undo: { renames: "acts" } },
      { name: "book", layout: "reverse", undo: { renames: "acts" } },
      { name: "notes", layout: "wrap", undo: { marks: false } },
      { name: "notes", layout: "reverse", undo: { marks: false } },
    ]),
  ).toMatchInlineSnapshot(`
    {
      "book reverse {"renames":"acts"}": {
        "active": "[{"id":2,"text":"b","archived":false}]",
        "again": "blocked",
        "next": "{"_tag":"Ready","of":"archive","edit":"…"}",
        "resendAddedSteps": 0,
        "shown": "{"_tag":"Ready","of":"archive","edit":"…"}",
        "undo": "blocked",
        "written": "[]",
      },
      "book reverse {}": {
        "active": "[{"id":2,"text":"b","archived":false}]",
        "again": "blocked",
        "next": "{"_tag":"Blocked","of":"archive","reason":"away"}",
        "resendAddedSteps": 0,
        "shown": "{"_tag":"Blocked","of":"archive","reason":"away"}",
        "undo": "blocked",
        "written": "[]",
      },
      "book wrap {"renames":"acts"}": {
        "active": "[{"id":2,"text":"b","archived":false}]",
        "again": "blocked",
        "next": "{"_tag":"Ready","of":"archive","edit":"…"}",
        "resendAddedSteps": 0,
        "shown": "{"_tag":"Ready","of":"archive","edit":"…"}",
        "undo": "blocked",
        "written": "[]",
      },
      "book wrap {}": {
        "active": "[{"id":2,"text":"b","archived":false}]",
        "again": "blocked",
        "next": "{"_tag":"Blocked","of":"archive","reason":"away"}",
        "resendAddedSteps": 0,
        "shown": "{"_tag":"Blocked","of":"archive","reason":"away"}",
        "undo": "blocked",
        "written": "[]",
      },
      "notes reverse {"marks":false}": {
        "active": "[{"id":2,"text":"b","archived":false}]",
        "again": "blocked",
        "next": "{"_tag":"Blocked","of":"archive","reason":"away"}",
        "resendAddedSteps": 0,
        "shown": "{"_tag":"Blocked","of":"archive","reason":"away"}",
        "undo": "blocked",
        "written": "[]",
      },
      "notes reverse {}": {
        "active": "[{"id":2,"text":"b","archived":false}]",
        "again": "blocked",
        "next": "{"_tag":"Blocked","of":"archive","reason":"away"}",
        "resendAddedSteps": 0,
        "shown": "{"_tag":"Blocked","of":"archive","reason":"away"}",
        "undo": "blocked",
        "written": "[]",
      },
      "notes wrap {"marks":false}": {
        "active": "[{"id":2,"text":"b","archived":false}]",
        "again": "blocked",
        "next": "{"_tag":"Blocked","of":"archive","reason":"away"}",
        "resendAddedSteps": 0,
        "shown": "{"_tag":"Blocked","of":"archive","reason":"away"}",
        "undo": "blocked",
        "written": "[]",
      },
      "notes wrap {}": {
        "active": "[{"id":2,"text":"b","archived":false}]",
        "again": "blocked",
        "next": "{"_tag":"Blocked","of":"archive","reason":"away"}",
        "resendAddedSteps": 0,
        "shown": "{"_tag":"Blocked","of":"archive","reason":"away"}",
        "undo": "blocked",
        "written": "[]",
      },
    }
  `);
});
it("migration, then a new edit, then the held button", async () => {
  expect({
    wrap: await run({ name: "book", layout: "wrap" }, "edit first"),
    reverse: await run({ name: "book", layout: "reverse" }, "edit first"),
    reverseActsOnly: await run(
      { name: "book", layout: "reverse", undo: { renames: "acts" } },
      "edit first",
    ),
  }).toMatchInlineSnapshot(`
    {
      "reverse": {
        "active": "[{"id":3,"text":"c","archived":false},{"id":2,"text":"b","archived":false}]",
        "again": "changed",
        "next": "{"_tag":"Ready","of":"save","edit":"…"}",
        "resendAddedSteps": 0,
        "shown": "{"_tag":"Blocked","of":"archive","reason":"away"}",
        "undo": "changed",
        "written": "[]",
      },
      "reverseActsOnly": {
        "active": "[{"id":3,"text":"c","archived":false},{"id":2,"text":"b","archived":false}]",
        "again": "changed",
        "next": "{"_tag":"Ready","of":"save","edit":"…"}",
        "resendAddedSteps": 0,
        "shown": "{"_tag":"Ready","of":"archive","edit":"…"}",
        "undo": "changed",
        "written": "[]",
      },
      "wrap": {
        "active": "[{"id":2,"text":"b","archived":false},{"id":3,"text":"c","archived":false}]",
        "again": "changed",
        "next": "{"_tag":"Ready","of":"save","edit":"…"}",
        "resendAddedSteps": 0,
        "shown": "{"_tag":"Blocked","of":"archive","reason":"away"}",
        "undo": "changed",
        "written": "[]",
      },
    }
  `);
});

// The smallest input found that the mended library still gets wrong, mildly. One note: reversing a list of one item
// changes nothing, so the marks agree and the button is shown as ready. The kernel refuses the change by its version.
it("a migration that leaves this record's value alone: the button is shown and then refused", async () => {
  const seen = await run({ name: "book", layout: "reverse" }, "one note");
  expect(seen).toMatchObject({
    shown: '{"_tag":"Ready","of":"archive","edit":"…"}',
    undo: "blocked",
    written: "[]",
    active: "[]",
  });
});
it.fails("wanted: a button that the kernel will refuse is not shown as ready", async () => {
  const seen = await run({ name: "book", layout: "reverse" }, "one note");
  expect(seen.shown).toContain("Blocked");
});

// Two upgrades. The kernel keeps the rename in the record, so the second code need not say `renamedFrom` again.
// The mended library reads the old name from the code, and writes the new name only when it next writes its log.
const twice = async (between: "nothing" | "an edit") => {
  const dir = folder();
  let p = await start(dir, Notes, notesLayer());
  await p.how("save", { text: "a" }, "m1");
  await p.how("archive", { id: 1 }, "m2");
  const button = await p.read("nextUndo");
  await p.kill();
  p = await start(dir, Notes, upgraded({ name: "book" }));
  if (between === "an edit") {
    await p.how("save", { text: "b" }, "m3");
    await p.how("undo", { edit: (await p.read("nextUndo")).edit }, "m4");
  }
  await p.kill();
  const third = await tryStart(dir, Notes, upgraded({ name: "book", forgets: true }));
  if (typeof third === "string") return third;
  const undo = answer(await third.how("undo", { edit: button.edit }, "m5"));
  await third.kill();
  return undo;
};
it("rename, then code without `renamedFrom`: the held Undo is lost unless the log was written in between", async () => {
  expect({ nothing: await twice("nothing"), edit: await twice("an edit") }).toMatchInlineSnapshot(`
    {
      "edit": "undone",
      "nothing": "changed",
    }
  `);
});
