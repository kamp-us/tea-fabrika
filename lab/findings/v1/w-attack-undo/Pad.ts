/** A small program for the attack: three states a person edits, and every option of the undo library passed through. */
import { Effect, Schema } from "effect";

import { Command, Program, State } from "../../../candidates/joined/kalfa/index.ts";
import * as Scoped from "../../edits/lib/Scoped.ts";
import { events as undoEvents } from "../../edits/lib/Words.ts";

const Doc = Schema.Struct({ body: Schema.String, seen: Schema.Int });
const Item = Schema.Struct({ id: Schema.Int, text: Schema.String, done: Schema.Boolean });
const Sizes = Schema.Struct({ done: Schema.Int, undone: Schema.Int });
const Text = { text: Schema.String };
const inputs = {
  write: Text,
  name: Text,
  body: Text,
  see: {},
  send: Text,
  forge: {},
  tick: {},
  swap: {},
  undoTitle: {},
  writeAndUndo: Text,
  undo: {},
  redo: {},
  undoThe: Scoped.Edit,
  redoThe: Scoped.Edit,
  undoB: {},
  redoB: {},
};
const views = {
  all: Schema.Struct({
    text: Schema.String,
    title: Schema.String,
    doc: Doc,
    items: Schema.Array(Item),
  }),
  nextUndo: Scoped.Choice,
  nextRedo: Scoped.Choice,
  nextUndoB: Scoped.Choice,
  size: Sizes,
};
export const Pad = Program.make("pad", {
  inputs,
  replies: { undoThe: Scoped.Undone, redoThe: Scoped.Redone },
  events: { ...undoEvents, wrote: Text },
  views,
});
/** The same program with no undo, to write while the library is away. */
export const PadBare = Program.make("pad", {
  inputs: { write: Text },
  events: { wrote: Text },
  views: { all: views.all },
});

const parts = (renamed = false) =>
  Effect.gen(function* () {
    const text = renamed
      ? yield* State.make("words", {
          schema: Schema.String,
          defaultValue: () => "",
          renamedFrom: ["text"],
        })
      : yield* State.make("text", { schema: Schema.String, defaultValue: () => "" });
    const items = yield* State.make("items", {
      schema: Schema.Array(Item),
      defaultValue: () => [
        { id: 1, text: "a", done: false },
        { id: 2, text: "b", done: true },
      ],
    });
    const title = yield* State.make("title", { schema: Schema.String, defaultValue: () => "" });
    const doc = yield* State.make("doc", {
      schema: Doc,
      defaultValue: () => ({ body: "", seen: 0 }),
    });
    const all = Effect.all({
      text: State.get(text),
      title: State.get(title),
      doc: State.get(doc),
      items: State.get(items),
    });
    return { text, title, doc, items, all };
  });

export const padLayer = (
  options: Scoped.Options = {},
  {
    second = false,
    renamed = false,
    lib = Scoped,
  }: { readonly second?: boolean; readonly renamed?: boolean; readonly lib?: typeof Scoped } = {},
) =>
  Pad.toLayer(
    Effect.gen(function* () {
      const { all, doc, items, text, title } = yield* parts(renamed);
      const edits = yield* lib.make("edits", options);
      const one = edits.over([text, title, doc]);
      const other = second ? (yield* lib.make("other", options)).over([text]) : one;
      /** The rule of section 6: starts from an edit to the title, and may also put the list back. */
      const titled = edits.over([title], { restores: [items] });
      const mail = yield* Command.make("mail", {
        payload: Text,
        success: Schema.Void,
        run: () => Effect.void,
        onSuccess: () => Effect.void,
      });
      yield* Pad.view("all", all);
      yield* Pad.view("nextUndo", one.choice);
      yield* Pad.view("nextRedo", one.redoChoice);
      yield* Pad.view("nextUndoB", other.choice);
      yield* Pad.view(
        "size",
        Effect.map(State.get(edits.log), ({ done, undone }) => ({
          done: done.length,
          undone: undone.length,
        })),
      );
      const write = Effect.fnUntraced(function* ({ text: value }: { readonly text: string }) {
        yield* State.set(text, value);
        yield* Pad.emit("wrote", { text: value });
      });
      return Pad.of({
        write,
        name: ({ text: value }) => State.set(title, value),
        body: ({ text: value }) => State.update(doc, (old) => ({ ...old, body: value })),
        see: () => State.update(doc, (old) => ({ ...old, seen: old.seen + 1 })),
        send: Effect.fnUntraced(function* ({ text: value }) {
          yield* State.set(text, value);
          yield* Command.request(mail, { text: value });
        }),
        forge: () =>
          State.update(edits.log, (old) => ({
            ...old,
            done: [
              {
                of: "forged",
                id: "forged",
                changes: [{ state: "title", redo: { set: "real" }, undo: { set: "FORGED" } }],
              },
            ],
          })),
        writeAndUndo: Effect.fnUntraced(function* ({ text: value }) {
          yield* State.set(text, value);
          yield* one.undo();
        }),
        tick: Effect.fnUntraced(function* () {
          yield* State.update(items, (all) =>
            all.map((item) => (item.id === 1 ? { ...item, done: true } : item)),
          );
          yield* State.set(title, "ticked 1");
        }),
        swap: () => State.update(items, (all) => all.toReversed()),
        undoTitle: titled.undo,
        undo: one.undo,
        redo: one.redo,
        undoThe: ({ edit }) => one.undoThe(edit),
        redoThe: ({ edit }) => one.redoThe(edit),
        undoB: other.undo,
        redoB: other.redo,
      });
    }),
  );

export const bareLayer = PadBare.toLayer(
  Effect.gen(function* () {
    const { all, text } = yield* parts();
    yield* State.retire("edits");
    yield* PadBare.view("all", all);
    return PadBare.of({
      write: Effect.fnUntraced(function* ({ text: value }) {
        yield* State.set(text, value);
        yield* PadBare.emit("wrote", { text: value });
      }),
    });
  }),
);
