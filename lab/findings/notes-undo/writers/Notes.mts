import { Context, Effect, Schema, Struct, TxRef } from "effect";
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

// The application already knows how to read. Only the two writers are services.
class Notebook extends Context.Service<Notebook, TxRef.TxRef<typeof Book.Type>>()(
  "notes/Notebook",
) {}
class Scratchpad extends Context.Service<Scratchpad, TxRef.TxRef<string>>()("notes/Scratchpad") {}

// A stand-in for the return type that a Program declaration would check.
type Closed = Effect.Effect<unknown, unknown, never>;
type Implementation = Record<string, Closed | ((...args: never[]) => Closed)>;

// These three raw references stay private to construction.
const restore = Effect.fnUntraced(function* (saved?: string) {
  const initial = saved === undefined ? fresh : decode(saved);
  const book = yield* TxRef.make(initial.book);
  const scratchpad = yield* TxRef.make(initial.scratchpad);
  const history = yield* TxRef.make(initial.history);

  const contents = Undo.target(
    Notebook.context(book),
    Contents,
    Effect.map(TxRef.get(book), focus.get),
    (value) => TxRef.update(book, (now) => focus.replace(Struct.pick(value, fields), now)),
  );
  const text = TxRef.get(scratchpad);
  const pad = Undo.target(Scratchpad.context(scratchpad), Schema.String, text, (value) =>
    TxRef.set(scratchpad, value),
  );
  const { edits, draft } = yield* Undo.make({ edits: contents, draft: pad }, history);

  const active = Effect.map(TxRef.get(book), (b) => b.notes.filter((n) => !n.archived));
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

  return { edits, draft, active, text, snapshot };
});

export const open = Effect.fnUntraced(function* (saved?: string) {
  const { edits, draft, active, text, snapshot } = yield* restore(saved);
  // In this notebook, saving a new note pins it. Archiving removes the pin.
  const save = Effect.fnUntraced(function* ({ text }: { text: string }) {
    if (!text.trim()) return yield* Effect.fail("empty draft" as const);
    return yield* TxRef.modify(yield* Notebook, (b) => {
      const note = { id: b.nextId, text, archived: false };
      return [note, { notes: [...b.notes, note], pins: [...b.pins, note.id], nextId: note.id + 1 }];
    });
  });
  const archive = ({ id }: { id: number }) =>
    Notebook.use((ref) =>
      TxRef.update(ref, (b) => ({
        ...b,
        notes: b.notes.map((n) => (n.id === id ? { ...n, archived: true } : n)),
        pins: b.pins.filter((pin) => pin !== id),
      })),
    );
  const type = ({ text }: { text: string }) =>
    Scratchpad.use((ref) => TxRef.update(ref, (s) => s + text));
  const clear = () => Scratchpad.use((ref) => TxRef.set(ref, ""));
  const copyFromScratchpad = Effect.fnUntraced(function* () {
    return yield* save({ text: yield* text });
  });
  const saveFromScratchpad = Effect.fnUntraced(function* () {
    const note = yield* copyFromScratchpad();
    yield* clear();
    return note;
  });

  const find = ({ text }: { text: string }) =>
    Effect.map(active, (notes) =>
      notes.filter((n) => n.text.toLowerCase().includes(text.toLowerCase())),
    );

  return {
    save: edits.record(save),
    archive: edits.record(archive),
    copyFromScratchpad: edits.record(copyFromScratchpad),
    saveFromScratchpad: edits.with(draft).record(saveFromScratchpad),
    type: draft.record(type),
    clear: draft.record(clear),
    undo: edits.undo,
    redo: edits.redo,
    undoDraft: draft.undo,
    redoDraft: draft.redo,
    find,
    active,
    text,
    snapshot,
  } satisfies Implementation;
});
