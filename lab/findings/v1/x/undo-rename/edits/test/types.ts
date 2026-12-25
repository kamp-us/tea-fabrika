/**
 * What the compiler refuses, and what it lets through. `tsc --noEmit -p findings/edits` checks this file: each
 * `@ts-expect-error` below is an error that must be there.
 */
import { Effect, Schema } from "effect";

import { Program, State } from "../../../../../../candidates/joined/kalfa/index.ts";
import * as Typed from "../lib/Typed.ts";

export const Pad = Program.make("pad", {
  inputs: { type: { text: Schema.String }, copy: {}, save: {}, undoNotes: {}, undoDraft: {} },
  views: { screen: Schema.String },
});

export const PadLayer = Pad.toLayer(
  Effect.gen(function* () {
    const notes = yield* Typed.make("notes", {
      schema: Schema.Array(Schema.String),
      defaultValue: () => [],
    });
    const draft = yield* Typed.make("draft", { schema: Schema.String, defaultValue: () => "" });
    const edits = yield* Typed.history("notes-edits", [notes]);
    const drafts = yield* Typed.history("draft-edits", [draft]);
    yield* Pad.view(
      "screen",
      Effect.map(
        Effect.all([notes.get, draft.get]),
        ([all, text]) => `notes ${all.join(",") || "-"} | draft ${text || "-"}`,
      ),
    );

    const copy = Effect.fnUntraced(function* () {
      const text = yield* draft.get;
      yield* notes.update((all) => [...all, text]);
    });
    const save = Effect.fnUntraced(function* () {
      yield* copy();
      yield* draft.set("");
    });
    const copyThatClears = Effect.fnUntraced(function* () {
      yield* copy();
      yield* draft.set("");
    });
    const type = ({ text }: { readonly text: string }) => draft.set(text);
    const good = {
      type: drafts.record("type", type),
      copy: edits.record("copy", copy),
      save: edits.with(draft).record("save", save),
      undoNotes: edits.undo,
      undoDraft: drafts.undo,
    };

    // 1. Leaving the draft writer out of `save` is a type error: the handler still needs `Writes<"draft">`.
    // @ts-expect-error
    Pad.of({ ...good, save: edits.record("save", save) });

    // 2. A clear hidden inside `copy` is the same type error.
    // @ts-expect-error
    Pad.of({ ...good, copy: edits.record("copy", copyThatClears) });

    // 3. A handler that edits and is not recorded at all is a type error too.
    // @ts-expect-error
    Pad.of({ ...good, type });

    // 4. NOT caught: the draft's undo command wired to the history of the notes. Both are `() => Effect<void>`.
    Pad.of({ ...good, undoDraft: edits.undo });

    // 5. NOT caught: typing recorded in the wrong history, when that history is given the draft. The types agree, and undo of the notes now takes typing back.
    Pad.of({ ...good, type: edits.with(draft).record("type", type) });

    // 6. NOT caught: a write with the kernel's own `State.set`, which says nothing of the state in its type.
    Pad.of({ ...good, copy: edits.record("copy", () => State.set(draft.state, "")) });

    // 7. A handler cannot be run directly, outside a step: it needs the step, and nothing but the host gives one. So in this
    //    kernel there is no "direct call through the service" to compare with a call through the host.
    //    The line does run when the layer is built, and it is refused, as said. The refusal is caught here, so that a
    //    test run does not end with an unhandled error (the director's one-line mend, 25 December).
    // @ts-expect-error
    void Effect.runPromise(State.set(draft.state, "x")).catch(() => {});

    return Pad.of(good);
  }),
);
