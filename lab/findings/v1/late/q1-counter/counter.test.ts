/**
 * Counter for question 1, on the rival's host rule: Brief's `hear` message is named by the count of notes.
 * The lab has no edit input, so this file adds one to a copy of the rival notebook. Nothing is sent outside.
 */
import { mkdirSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { Schema } from "effect";
import { expect, it } from "vitest";

import { fail, make, model } from "../../rival/Machine.ts";
import { brief } from "../../study/notes/rival/brief.ts";
import { open as start } from "../../test/kit.ts";

const Note = Schema.Struct({ id: Schema.Number, text: Schema.String });
const m = model({ notes: Schema.Array(Note) });
const notebook = make("notebook", {
  model: m.fields,
  init: () => ({ notes: [] }),
  events: { saved: Schema.Struct({ id: Schema.Number }) },
  inputs: {
    save: m.input({
      payload: { text: Schema.String },
      success: Note,
      error: Schema.Struct({ _tag: Schema.Literal("Empty") }),
      run: (model, { text }) => {
        if (text.trim() === "") return fail({ _tag: "Empty" as const });
        const note = { id: model.notes.length + 1, text };
        return { model: { notes: [...model.notes, note] }, answer: note, events: [["saved", { id: note.id }]] };
      },
    }),
    edit: m.input({
      payload: { id: Schema.Number, text: Schema.String },
      success: Note,
      error: Schema.Struct({ _tag: Schema.Literal("Empty") }),
      run: (model, { id, text }) => ({
        model: { notes: model.notes.map((n) => (n.id === id ? { id, text } : n)) },
        answer: { id, text },
        events: [],
      }),
    }),
  },
  outputs: { notes: m.output(Schema.Array(Note), (model) => model.notes) },
});

it("a resend of a Brief message after one note edit", async () => {
  const dir = mkdtempSync(join(tmpdir(), "q1-counter-"));
  mkdirSync(join(dir, "notebook"));
  mkdirSync(join(dir, "brief"));
  const book = await start(join(dir, "notebook"), notebook as any, (notebook as any).layer);
  const listener = await start(join(dir, "brief"), brief as any, (brief as any).layer);
  const notes = async () =>
    (notebook as any).read(await book.read("model"), "notes") as ReadonlyArray<unknown>;
  // The rival host's rule, copied from `study/notes/rival/open.ts`.
  const toBrief = async (id: string, input: string, payload: unknown) => {
    const all = await notes();
    await listener.ask("hear", { notes: all }, `hear:${all.length}`);
    return listener.ask(input, payload, id);
  };
  const seen = async (f: () => Promise<unknown>) => f().then((ok) => ({ ok }), (e) => ({ threw: String(e).slice(0, 300) }));

  await book.ask("save", { text: "see a.ts" }, "s1");
  await toBrief("c1", "connect", {});
  const first = await toBrief("m1", "changed", { path: "a.ts" });
  await book.ask("edit", { id: 1, text: "see b.ts" }, "e1");
  const again = await seen(() => toBrief("m1", "changed", { path: "a.ts" }));
  const fresh = await seen(() => toBrief("m2", "changed", { path: "b.ts" }));
  const count = (await notes()).length;
  console.log(JSON.stringify({ first, again, fresh, count }, null, 1));
  await book.kill();
  await listener.kill();
  expect(count).toBe(1);
  expect(again).toEqual({ ok: first });
  expect(fresh).toEqual({ ok: { path: "b.ts", notes: [1] } });
});
