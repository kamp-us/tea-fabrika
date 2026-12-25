/** A small notebook whose read `words` fails with a declared `NoNote`. Made-up data. */
import { Effect, Schema } from "effect";
import { Rpc, RpcGroup } from "effect/rpc";

import { Program as Old } from "../../candidate2/kalfa.ts";
import { Program, State } from "./kalfa.ts";

const Note = Schema.Struct({ id: Schema.Int, text: Schema.String });
const Words = Schema.Array(Schema.String);
export class NoNote extends Schema.TaggedError<NoNote>()("NoNote", { id: Schema.Int }) {}

const inputs = RpcGroup.make(
  Rpc.make("save", { payload: { text: Schema.String }, success: Note }),
  // An input that uses the read inside its step, and declares the read's failure as its own.
  Rpc.make("shout", { payload: { id: Schema.Int }, success: Note, error: NoNote }),
);
export const reads = RpcGroup.make(
  Rpc.make("words", { payload: { id: Schema.Int }, success: Words, error: NoNote }),
  Rpc.make("count", { success: Schema.Int }),
);
export const Notebook = Program.make("notebook", { inputs, reads, outputs: {} });

export const NotebookLive = Notebook.toLayer(
  Effect.gen(function* () {
    const notes = yield* State.make("notes", {
      schema: Schema.Array(Note),
      defaultValue: () => [],
    });
    const find = (id: number) =>
      Effect.flatMap(State.get(notes), (all) => {
        const note = all.find((one) => one.id === id);
        return note === undefined ? Effect.fail(new NoNote({ id })) : Effect.succeed(note);
      });
    return {
      outputs: {},
      reads: {
        words: ({ id }) => Effect.map(find(id), (note) => note.text.toLowerCase().split(" ")),
        count: () => Effect.map(State.get(notes), (all) => all.length),
      },
      inputs: {
        save: Effect.fnUntraced(function* ({ text }) {
          const all = yield* State.get(notes);
          const note = { id: all.length + 1, text };
          yield* State.set(notes, [...all, note]);
          return note;
        }),
        // The write comes first, so a failed read in the step must take the write back.
        shout: Effect.fnUntraced(function* ({ id }) {
          const all = yield* State.get(notes);
          yield* State.set(
            notes,
            all.map((one) => (one.id === id ? one : { ...one, text: `${one.text}?` })),
          );
          const note = yield* find(id);
          const loud = { id, text: note.text.toUpperCase() };
          yield* State.set(
            notes,
            all.map((one) => (one.id === id ? loud : one)),
          );
          return loud;
        }),
      },
    };
  }),
);

/** The same notebook before the change: candidate 2 as it is, and `null` for a note that is not there. */
export const OldNotebook = Old.make("notebook", {
  inputs: RpcGroup.make(Rpc.make("save", { payload: { text: Schema.String }, success: Note })),
  reads: RpcGroup.make(
    Rpc.make("words", { payload: { id: Schema.Int }, success: Schema.NullOr(Words) }),
  ),
  outputs: {},
});
export const OldNotebookLive = OldNotebook.toLayer(
  Effect.gen(function* () {
    const notes = yield* State.make("notes", {
      schema: Schema.Array(Note),
      defaultValue: () => [],
    });
    return {
      outputs: {},
      reads: {
        words: ({ id }) =>
          Effect.map(
            State.get(notes),
            (all) =>
              all
                .find((one) => one.id === id)
                ?.text.toLowerCase()
                .split(" ") ?? null,
          ),
      },
      inputs: {
        save: Effect.fnUntraced(function* ({ text }) {
          const all = yield* State.get(notes);
          const note = { id: all.length + 1, text };
          yield* State.set(notes, [...all, note]);
          return note;
        }),
      },
    };
  }),
);
