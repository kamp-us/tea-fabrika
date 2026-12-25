/**
 * The receiver that checks the captured edit: the button sends the edit it was shown, and the handler takes back that
 * edit and no other, in one step. The view and the handler share one decision.
 */
import { Effect } from "effect";

import { DeskChecked, parts } from "../Desk.ts";
import * as Scoped from "../lib/Scoped.ts";

export const layer = () =>
  DeskChecked.toLayer(
    Effect.gen(function* () {
      const { draft, handlers, notes, pins } = yield* parts();
      const edits = yield* Scoped.make("edits");
      const inNotes = edits.over([notes, pins], { restores: [draft] });
      yield* DeskChecked.view("nextInNotes", inNotes.choice);
      return DeskChecked.of({ ...handlers, undoNotes: ({ edit }) => inNotes.undoThe(edit) });
    }),
  );
