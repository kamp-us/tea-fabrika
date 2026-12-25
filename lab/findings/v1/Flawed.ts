/**
 * A small notebook whose `save` has a fault that only some inputs meet, as a real one would. With the fault on, saving the
 * text `b` writes the note and then answers with an id that is not a whole number, or dies after the write.
 * The same page is made three times, once for each way to recover.
 */
import { Effect, Schema } from "effect";
import { Rpc, RpcGroup } from "effect/rpc";

import { Program, type Recover, State } from "../author/kalfa.ts";

const Note = Schema.Struct({ id: Schema.Int, text: Schema.String });
/** A test sets this. `mended` is the code after somebody fixed it. */
export const fault: { kind: "value" | "die" | "mended" } = { kind: "value" };

export const book = (recover: Recover) => {
  const Book = Program.make("book", {
    inputs: RpcGroup.make(Rpc.make("save", { payload: { text: Schema.String }, success: Note })),
    events: { saved: Schema.Struct({ id: Schema.Int }) },
    outputs: { all: Schema.Array(Note) },
    recover,
  });
  const BookLive = Book.toLayer(
    Effect.gen(function* () {
      const notes = yield* State.make("notes", {
        schema: Schema.Array(Note),
        defaultValue: () => [],
      });
      const ids = yield* State.make("next", { schema: Schema.Int, defaultValue: () => 1 });
      return {
        outputs: { all: State.get(notes) },
        inputs: {
          save: Effect.fnUntraced(function* ({ text }) {
            const id = yield* State.modify(ids, (n) => [n, n + 1]);
            yield* State.update(notes, (all) => [...all, { id, text }]);
            yield* Book.emit("saved", { id });
            if (text === "b" && fault.kind === "die") return yield* Effect.die(new Error("a bug"));
            return { id: text === "b" && fault.kind === "value" ? id + 0.5 : id, text };
          }),
        },
      };
    }),
  );
  return { Book, BookLive };
};
