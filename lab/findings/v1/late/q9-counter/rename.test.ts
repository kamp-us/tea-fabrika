/**
 * Counter for question 9. The smallest upgrade tried: the new code only RENAMES the state (`notes` to `book`).
 * Same layout, same data, same Undo library under the same name. Does a button held from before still undo?
 */
import { Effect, Schema } from "effect";
import { expect, it } from "vitest";

import * as Sequence from "../../../../candidates/joined/lib/Sequence.ts";
import * as Undo from "../../../edits/lib/Scoped.ts";
import { State } from "../../candidate2/kalfa.ts";
import { Missing, Notes, notesLayer } from "../../candidate2/pages.ts";
import { flat, folder, short, start } from "../../w-replace/kit.ts";

const Note = Schema.Struct({ id: Schema.Int, text: Schema.String, archived: Schema.Boolean });
const List = Schema.Array(Note);

/** The new code. `name` is the state's name: "notes" changes nothing, "book" is a rename with no layout change. */
const renamed = (name: "notes" | "book") =>
  Notes.toLayer(
    Effect.gen(function* () {
      const book = yield* State.make(name, {
        schema: List,
        defaultValue: () => [],
        ...(name === "book" ? { renamedFrom: ["notes"] } : {}),
      });
      const ids = yield* Sequence.make("note-ids");
      yield* State.retire("audit");
      yield* State.retire("search");
      const edits = (yield* Undo.make("edits")).over([book], { restores: [] });
      return {
        outputs: {
          active: Effect.map(State.get(book), (all) => all.filter((note) => !note.archived)),
          trail: Effect.succeed({ full: false, lines: [] }),
          behind: Effect.succeed([]),
          ...edits.outputs,
        },
        reads: { find: () => Effect.succeed([]) },
        inputs: {
          save: Effect.fnUntraced(function* ({ text }) {
            const note = { id: yield* ids.next, text, archived: false };
            yield* State.update(book, (all) => [...all, note]);
            yield* Notes.emit("saved", { id: note.id });
            return note;
          }),
          archive: Effect.fnUntraced(function* ({ id }) {
            const all = yield* State.get(book);
            const note = all.find((each) => each.id === id);
            if (note === undefined) return yield* new Missing({ id });
            const gone = { ...note, archived: true };
            yield* State.update(book, (each) => each.map((n) => (n.id === id ? gone : n)));
            return gone;
          }),
          ...edits.inputs,
        },
      } as any;
    }),
  );
const answer = (how: string) => {
  const exit = JSON.parse(how);
  return exit._tag === "Success" ? flat(exit.value) : `FAILED ${short(exit.cause)}`;
};
const run = async (second: "first code" | "notes" | "book") => {
  const dir = folder();
  let p = await start(dir, Notes, notesLayer());
  await p.how("save", { text: "buy milk" }, "m1");
  await p.how("archive", { id: 1 }, "m2");
  const button = await p.read("nextUndo"); // held over the upgrade
  await p.kill();
  try {
    p = await start(dir, Notes, second === "first code" ? notesLayer() : renamed(second));
  } catch (error) {
    return `REFUSED ${short(error)}`;
  }
  const undo = answer(await p.how("undo", { edit: button.edit }, "m3"));
  const active = flat(await p.tryRead("active"));
  await p.kill();
  return { undo, active };
};

it("control: no upgrade, the held button undoes", async () => {
  expect(await run("first code")).toMatchInlineSnapshot(`
    {
      "active": "[{"id":1,"text":"buy milk","archived":false}]",
      "undo": ""undone"",
    }
  `);
});
it("upgrade that changes no state name and no layout", async () => {
  expect(await run("notes")).toMatchInlineSnapshot(`
    {
      "active": "[{"id":1,"text":"buy milk","archived":false}]",
      "undo": ""undone"",
    }
  `);
});
it("upgrade that only renames the state, same layout", async () => {
  expect(await run("book")).toMatchInlineSnapshot(`
    {
      "active": "[]",
      "undo": ""changed"",
    }
  `);
});
