import { Effect, Schema, Struct, TxRef } from "effect";

const Note = Schema.Struct({ id: Schema.Int, text: Schema.String });
const Notebook = Schema.Struct({
  notes: Schema.Array(Note),
  pins: Schema.Array(Schema.Int),
  nextId: Schema.Int,
});

const fields = ["notes", "pins"] as const;
const Contents = Notebook.mapFields(Struct.pick(fields));
const focus = Schema.toIsoSource(Notebook).pick(fields);

const contents = (book: TxRef.TxRef<typeof Notebook.Type>) => ({
  schema: Contents,
  read: Effect.map(TxRef.get(book), focus.get),
  restore: (saved: typeof Contents.Type) =>
    TxRef.update(book, (now) => focus.replace(Struct.pick(saved, fields), now)),
});
const check = Effect.gen(function* () {
  const book = yield* TxRef.make<typeof Notebook.Type>({ notes: [], pins: [], nextId: 7 });
  const scratchpad = yield* TxRef.make<string>("milk");
  const editable = contents(book);
  const recorded = yield* Effect.tx(
    Effect.gen(function* () {
      const before = yield* editable.read;
      const text = yield* TxRef.get(scratchpad);
      yield* TxRef.update(book, (b) => ({
        ...b,
        notes: [...b.notes, { id: b.nextId, text }],
        pins: [b.nextId],
        nextId: b.nextId + 1,
      }));
      yield* TxRef.set(scratchpad, "");
      const after = yield* editable.read;
      return { before, after, text };
    }),
  );
  const codec = Schema.fromJsonString(editable.schema);
  const encodedBefore = Schema.encodeSync(codec)(recorded.before);
  const decoded = Schema.decodeUnknownSync(codec)(encodedBefore, { onExcessProperty: "error" });
  const replace = Effect.gen(function* () {
    yield* editable.restore(decoded);
    yield* TxRef.set(scratchpad, recorded.text);
  });
  const failed = yield* Effect.isFailure(Effect.tx(Effect.andThen(replace, Effect.fail("stop"))));
  const read = Effect.all({ book: TxRef.get(book), pad: TxRef.get(scratchpad) });
  const afterFailure = yield* read;
  if (
    !failed ||
    afterFailure.book.nextId !== 8 ||
    afterFailure.book.notes[0]?.text !== "milk" ||
    afterFailure.book.pins[0] !== 7 ||
    afterFailure.pad !== ""
  )
    return yield* Effect.die("rollback");
  yield* Effect.tx(replace);
  const afterRestore = yield* read;
  if (
    afterRestore.book.nextId !== 8 ||
    afterRestore.book.notes.length ||
    afterRestore.book.pins.length ||
    afterRestore.pad !== "milk"
  )
    return yield* Effect.die("bad restore");
  const unrelated = yield* Effect.tx(
    Effect.gen(function* () {
      yield* TxRef.set(scratchpad, "bread");
      return (yield* Effect.Transaction).journal.has(book);
    }),
  );
  const observed = yield* Effect.tx(
    Effect.gen(function* () {
      yield* editable.read;
      yield* TxRef.set(scratchpad, "cheese");
      return (yield* Effect.Transaction).journal.has(book);
    }),
  );
  if (unrelated || !observed) return yield* Effect.die("read set");
  console.log(
    JSON.stringify({
      recorded,
      encodedBefore,
      afterFailure,
      afterRestore,
      bookInJournal: { unrelated, observed },
    }),
  );
});
await Effect.runPromise(check);
