import { Effect, Schema, TxRef } from "effect";
import * as Undo from "./Undo.mts";
await Effect.runPromise(
  Effect.gen(function* () {
    for (const registered of [false, true]) {
      const notes = yield* TxRef.make([]);
      const draft = yield* TxRef.make("milk");
      const ids = yield* TxRef.make(7);
      const h = yield* TxRef.make(Undo.empty);
      const targets = {
        edits: Undo.target(Schema.Array(Schema.String), TxRef.get(notes), (x) =>
          TxRef.set(notes, x),
        ),
      };
      if (registered)
        targets.draft = Undo.target(Schema.String, TxRef.get(draft), (x) => TxRef.set(draft, x));
      const { edits } = yield* Undo.bind(h, targets);
      const saveFromScratchpad = Effect.fnUntraced(function* () {
        const text = yield* TxRef.get(draft);
        yield* TxRef.update(notes, (a) => [...a, text]);
        yield* TxRef.update(ids, (i) => i + 1);
        yield* TxRef.set(draft, "");
      });
      yield* edits.record(saveFromScratchpad)();
      const undo = yield* edits.undo;
      console.log({
        registered,
        undo,
        notes: yield* TxRef.get(notes),
        draft: yield* TxRef.get(draft),
        ids: yield* TxRef.get(ids),
      });
    }
  }),
);
