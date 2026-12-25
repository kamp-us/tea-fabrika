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
import { Deferred, Fiber } from "effect";

// A pair of one-shot gates forces the same interleaving in every case.
// They synchronize the test only, outside the data being committed.
const typeWhileSaving = Effect.fnUntraced(function* (observe: "draft" | "all" | "journal") {
  const book = yield* TxRef.make<typeof Notebook.Type>({ notes: [], pins: [], nextId: 7 });
  const pad = yield* TxRef.make<string>("");
  const staged = yield* Deferred.make<void>();
  const resume = yield* Deferred.make<void>();
  const typing = yield* Effect.forkChild(
    Effect.tx(
      Effect.gen(function* () {
        const tx = yield* Effect.Transaction;
        if (observe === "all") yield* contents(book).read;
        yield* TxRef.update(pad, (text) => text + "b");
        if (observe === "journal" && tx.journal.get(book)?.written)
          return yield* Effect.die("unexpected book write");
        if (tx.attempt === 1) {
          yield* Deferred.succeed(staged, undefined);
          yield* Deferred.await(resume);
        }
        return { attempts: tx.attempt, reason: tx.retryReason, readsBook: tx.journal.has(book) };
      }),
    ),
  );
  yield* Deferred.await(staged);
  yield* TxRef.set(book, { notes: [{ id: 7, text: "milk" }], pins: [], nextId: 8 });
  yield* Deferred.succeed(resume, undefined);
  const result = yield* Fiber.join(typing);
  const text = yield* TxRef.get(pad);
  const expected = observe === "all" ? 2 : 1;
  if (result.attempts !== expected || text !== "b") return yield* Effect.die("wrong typing result");
  return { observe, ...result, text };
});
const interleavings = Effect.all([
  typeWhileSaving("draft"),
  typeWhileSaving("all"),
  typeWhileSaving("journal"),
]);
console.log(await Effect.runPromise(interleavings.pipe(Effect.timeout("5 seconds"))));
