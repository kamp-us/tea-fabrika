import { Effect, Schema, SchemaGetter, TxRef } from "effect";

const Notes = Schema.Array(Schema.String);
const History = Schema.Struct({
  past: Schema.Array(Notes),
  present: Notes,
  future: Schema.Array(Notes),
});
type H = typeof History.Type;

class Undoable {
  readonly #ref: TxRef.TxRef<H>;
  constructor(ref: TxRef.TxRef<H>) {
    this.#ref = ref;
  }
  get current() {
    return Effect.map(TxRef.get(this.#ref), (h) => h.present);
  }
  set(present: H["present"]) {
    return TxRef.update(this.#ref, (h) => ({
      past: [...h.past, h.present],
      present,
      future: [],
    }));
  }
  get undo() {
    return TxRef.update(this.#ref, (h) =>
      h.past.length === 0
        ? h
        : {
            past: h.past.slice(0, -1),
            present: h.past.at(-1)!,
            future: [h.present, ...h.future],
          },
    );
  }
  get redo() {
    return TxRef.update(this.#ref, (h) =>
      h.future.length === 0
        ? h
        : {
            past: [...h.past, h.present],
            present: h.future[0]!,
            future: h.future.slice(1),
          },
    );
  }
  static restore = (h: H) => Effect.map(TxRef.make(h), (ref) => new Undoable(ref));
  static make = (present: H["present"]) => Undoable.restore({ past: [], present, future: [] });
  static schema = History.pipe(
    Schema.decodeTo(Schema.instanceOf(Undoable), {
      decode: SchemaGetter.transformEffect(Undoable.restore),
      encode: SchemaGetter.transformEffect((u) => TxRef.get(u.#ref)),
    }),
  );
}
const Pair = Schema.Struct({ notes: Undoable.schema, drafts: Undoable.schema });
const encode = Schema.encodeEffect(Pair);
const decode = Schema.decodeUnknownEffect(Pair, { onExcessProperty: "error" });
const check = (ok: boolean) => {
  if (!ok) throw Error("check failed");
};
const main = Effect.gen(function* () {
  const input = (globalThis as any).process.argv[2];
  if (input) {
    const pair = yield* decode(JSON.parse(input));
    const { notes, drafts } = pair;
    yield* notes.undo;
    check((yield* notes.current)[0] === "tea" && (yield* drafts.current).length === 0);
    yield* drafts.undo;
    check((yield* drafts.current)[0] === "coffee");
    console.log("undo", yield* notes.current, yield* drafts.current);
    yield* notes.redo;
    yield* drafts.redo;
    check(JSON.stringify(yield* encode(pair)) === input);
    check(
      yield* Effect.isFailure(
        decode({ ...JSON.parse(input), notes: { ...JSON.parse(input).notes, newField: true } }),
      ),
    );
    console.log("redo restored both, unknown field rejected");
    return;
  }
  const notes = yield* Undoable.make(["tea"]);
  const drafts = yield* Undoable.make(["coffee"]);
  const pair = { notes, drafts };
  yield* notes.set([]);
  yield* drafts.set([]);
  const before = JSON.stringify(yield* encode(pair));
  const failed = yield* Effect.isFailure(
    Effect.tx(
      Effect.gen(function* () {
        yield* notes.set(["uncommitted"]);
        check((yield* encode(pair)).notes.present[0] === "uncommitted");
        return yield* Effect.fail("reject");
      }),
    ),
  );
  check(failed && JSON.stringify(yield* encode(pair)) === before);
  console.log(before);
});
await Effect.runPromise(main);
