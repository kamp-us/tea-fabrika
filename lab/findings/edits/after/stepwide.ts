/** After, with the challenger: one log of whole steps, and two undo commands over it. Three lines differ from before. */
import { Effect } from "effect";

import { Desk, parts } from "../Desk.ts";
import * as Scoped from "../lib/Scoped.ts";

export const layer = (
  options: {
    readonly hiddenClear?: boolean;
    readonly crossed?: boolean;
    readonly draftKeepsToItself?: boolean;
    readonly marks?: boolean;
  } = {},
) =>
  Desk.toLayer(
    Effect.gen(function* () {
      const { draft, handlers, notes, pins } = yield* parts(options);
      const edits = yield* Scoped.make("edits", { marks: options.marks ?? true });
      const inNotes = edits.over([notes, pins]);
      // `crossed` is a mistake made on purpose: the draft's command is over the notes.
      const inDraft = options.crossed
        ? edits.over([notes, pins])
        : edits.over([draft], options.draftKeepsToItself ? { shared: "refuse" } : {});
      return Desk.of({
        ...handlers,
        undoNotes: inNotes.undo,
        redoNotes: inNotes.redo,
        undoDraft: inDraft.undo,
        redoDraft: inDraft.redo,
      });
    }),
  );
