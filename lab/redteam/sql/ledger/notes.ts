import { Effect, Schema } from "effect";

import { type Cell, type Handlers, Step } from "./kernel.ts";

const Note = Schema.Struct({ id: Schema.Int, text: Schema.String, archived: Schema.Boolean });
export const notes: Cell<ReadonlyArray<typeof Note.Type>> = { name: "notes", schema: Schema.Array(Note), initial: [], kind: "history" };
export const last: Cell<number> = { name: "sequence/notes", schema: Schema.Int, initial: 0, kind: "bookkeeping" };

export const handlers: Handlers = {
  save: ({ text }: { readonly text: string }) =>
    Effect.gen(function* () {
      const step = yield* Step;
      const id = (yield* step.get(last)) + 1;
      yield* Effect.yieldNow; // a handler may wait: the other copy runs here
      yield* step.set(last, id);
      yield* step.set(notes, [...(yield* step.get(notes)), { id, text, archived: false }]);
      yield* step.say("saved", { id, text });
    }),
  undo: () => Effect.gen(function* () { const step = yield* Step; yield* step.say((yield* step.undo) ? "undone" : "nothing-to-undo", {}); }),
  boom: () => Effect.gen(function* () { const step = yield* Step; yield* step.set(last, 99); yield* step.say("no", {}); yield* Effect.fail("boom"); }),
};
