/** Notes in the Elm shape, on the engine under today's product. One model, one message at a time, no effect in sight. */
import { Cmd, Machine } from "@demlik/tea/effect";
import { Schema } from "effect";

import { type History, undoable } from "./undo.ts";

const Note = Schema.Struct({ id: Schema.Int, text: Schema.String, archived: Schema.Boolean });
const Model = Schema.Struct({ notes: Schema.Array(Note), last: Schema.Int });
export type Model = typeof Model.Type;
export const empty: Model = { notes: [], last: 0 };

const Save = Schema.TaggedStruct("save", { text: Schema.String });
const Find = Schema.TaggedStruct("find", { text: Schema.String });
const Archive = Schema.TaggedStruct("archive", { id: Schema.Int });
const Undo = Schema.TaggedStruct("undo", {});
const Redo = Schema.TaggedStruct("redo", {});

/** The engine has no events. An event is a command whose handler tells it, at least once. */
export const Say = Cmd.make("say", {
  input: Schema.Struct({ name: Schema.String, data: Schema.Json }),
  ok: Schema.Struct({}),
  err: [],
});
const say = (name: string, data: Schema.Json) => Say({ name, data });
type Step = readonly [Model, ReadonlyArray<ReturnType<typeof Say>>];

/** What Notes does. A sequence cannot be asked for an id here: its number is a field that each cell must thread. */
export const cells = {
  save: (model: Model, { text }: typeof Save.Type): Step => {
    const note = { id: model.last + 1, text, archived: false };
    return [{ notes: [...model.notes, note], last: note.id }, [say("saved", note)]];
  },
  find: (model: Model, { text }: typeof Find.Type): Step => [
    model,
    [say("found", { text, notes: model.notes.filter((note) => !note.archived && note.text.includes(text)) })],
  ],
  archive: (model: Model, { id }: typeof Archive.Type): Step => {
    const note = model.notes.find((each) => each.id === id && !each.archived);
    if (note === undefined) return [model, [say("missing", { id })]];
    const archived = { ...note, archived: true };
    return [{ ...model, notes: model.notes.map((each) => (each.id === id ? archived : each)) }, [say("archived", archived)]];
  },
};

/** Undo takes back the whole model, whoever put a field there. The last id stays, so no id is given twice. */
export const withUndo = undoable<Model>({ keep: 20, carry: (now, back) => ({ ...back, last: now.last }) })(cells);

const Past = Schema.Struct({ now: Model, past: Schema.Array(Model), future: Schema.Array(Model) });
export const machine = Machine.make({
  model: Past,
  msg: Schema.Union([Save, Find, Archive, Undo, Redo]),
  cmds: [Say],
  init: (loaded) => [loaded ?? ({ now: empty, past: [], future: [] } satisfies History<Model>), []],
  update: { ...withUndo, say_ok: (model) => [model, []], say_err: (model) => [model, []] },
});
