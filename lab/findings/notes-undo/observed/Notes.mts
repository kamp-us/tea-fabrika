import { Effect, Schema, Struct, TxRef } from "effect";
import * as Undo from "./Undo.mts";

const Note = Schema.Struct({
  id: Schema.Int,
  text: Schema.NonEmptyString,
  archived: Schema.Boolean,
});
const Book = Schema.Struct({
  notes: Schema.Array(Note),
  pins: Schema.Array(Schema.Int),
  nextId: Schema.Int,
});

const Snapshot = Schema.Struct({ book: Book, scratchpad: Schema.String, history: Undo.History });
const json = Schema.fromJsonString(Snapshot);
const decode = Schema.decodeUnknownSync(json, { onExcessProperty: "error" });
const encode = Schema.encodeSync(json);
const fresh: typeof Snapshot.Type = {
  book: { notes: [], pins: [], nextId: 7 },
  scratchpad: "",
  history: Undo.empty,
};

// Undo restores notes and pins. A new note can never reuse an issued ID.
const fields = ["notes", "pins"] as const;
const Contents = Book.mapFields(Struct.pick(fields));
const focus = Schema.toIsoSource(Book).pick(fields);

export const open = Effect.fnUntraced(function* (saved?: string) {
  const initial = saved === undefined ? fresh : decode(saved);
  const book = yield* TxRef.make(initial.book);
  const scratchpad = yield* TxRef.make(initial.scratchpad);
  const history = yield* TxRef.make(initial.history);

  const { edits, draft } = yield* Undo.bind(history, {
    edits: Undo.target(Contents, Effect.map(TxRef.get(book), focus.get), (value) =>
      TxRef.update(book, (now) => focus.replace(Struct.pick(value, fields), now)),
    ),
    draft: Undo.target(Schema.String, TxRef.get(scratchpad), (text) => TxRef.set(scratchpad, text)),
  });

  // In this notebook, saving a new note pins it. Archiving removes the pin.
  const save = Effect.fnUntraced(function* ({ text }: { text: string }) {
    if (!text.trim()) return yield* Effect.fail("empty draft" as const);
    return yield* TxRef.modify(book, (b) => {
      const note = { id: b.nextId, text, archived: false };
      return [note, { notes: [...b.notes, note], pins: [...b.pins, note.id], nextId: note.id + 1 }];
    });
  });
  const archive = ({ id }: { id: number }) =>
    TxRef.update(book, (b) => ({
      ...b,
      notes: b.notes.map((n) => (n.id === id ? { ...n, archived: true } : n)),
      pins: b.pins.filter((pin) => pin !== id),
    }));
  const type = ({ text }: { text: string }) => TxRef.update(scratchpad, (s) => s + text);
  const clear = () => TxRef.set(scratchpad, "");
  const saveFromScratchpad = Effect.fnUntraced(function* () {
    const note = yield* save({ text: yield* TxRef.get(scratchpad) });
    yield* clear();
    return note;
  });

  const active = Effect.map(TxRef.get(book), (b) => b.notes.filter((n) => !n.archived));
  const find = ({ text }: { text: string }) =>
    Effect.map(active, (notes) =>
      notes.filter((n) => n.text.toLowerCase().includes(text.toLowerCase())),
    );
  const snapshot = Effect.tx(
    Effect.map(
      Effect.all({
        book: TxRef.get(book),
        scratchpad: TxRef.get(scratchpad),
        history: TxRef.get(history),
      }),
      encode,
    ),
  );

  return {
    save: edits.record(save),
    archive: edits.record(archive),
    saveFromScratchpad: edits.record(saveFromScratchpad),
    type: draft.record(type),
    clear: draft.record(clear),
    undo: edits.undo,
    redo: edits.redo,
    undoDraft: draft.undo,
    redoDraft: draft.redo,
    find,
    active,
    text: TxRef.get(scratchpad),
    snapshot,
  };
});
