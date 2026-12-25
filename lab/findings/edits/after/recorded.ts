/**
 * After, with history on selected edits: each handler that edits is wrapped, and names the places it may change.
 * `save` is the shared one: it is an edit of the notes that also writes the draft.
 *
 * - `omitDraft` leaves the draft writer out of `save`.
 * - `strong` turns on the comparison at undo and the guard on every step.
 * - `both` records `save` in the draft's history too.
 */
import { Effect } from "effect";

import { Desk, parts } from "../Desk.ts";
import * as Recorded from "../lib/Recorded.ts";

export interface Options {
  readonly hiddenClear?: boolean;
  readonly omitDraft?: boolean;
  readonly strong?: boolean;
  readonly both?: boolean;
  /** The guard asks about every state that can go back, and not only about those of a history. */
  readonly every?: boolean;
  /** The draft has no history of its own. */
  readonly noDrafts?: boolean;
  /** Makes the two histories in the other order. */
  readonly reversed?: boolean;
  /** A mistake: typing is recorded in the history of the notes. */
  readonly crossed?: boolean;
}

export const layer = ({
  both = false,
  crossed = false,
  every = false,
  hiddenClear = false,
  noDrafts = false,
  omitDraft = false,
  reversed = false,
  strong = false,
}: Options = {}) =>
  Desk.toLayer(
    Effect.gen(function* () {
      const { draft, handlers, notes, pins } = yield* parts({ hiddenClear });
      const forNotes = Recorded.make("notes-edits", [Recorded.whole(notes), Recorded.whole(pins)], {
        compare: strong,
      });
      const forDraft = Recorded.make("draft-edits", noDrafts ? [] : [Recorded.whole(draft)], {
        compare: strong,
      });
      // Two histories of one kind: the same fields, other contents. Only the name tells them apart.
      let edits: Recorded.History, drafts: Recorded.History;
      if (reversed) {
        drafts = yield* forDraft;
        edits = yield* forNotes;
      } else {
        edits = yield* forNotes;
        drafts = yield* forDraft;
      }
      if (strong) yield* Recorded.guard("edits-guard", [edits, drafts], { every });
      const save = (omitDraft ? edits : edits.with(draft)).record("save", handlers.save);
      return Desk.of({
        ...handlers,
        type: (crossed ? edits : drafts).record("type", handlers.type),
        clear: drafts.record("clear", handlers.clear),
        copy: edits.record("copy", handlers.copy),
        save: both ? drafts.record("save", save) : save,
        archive: edits.record("archive", handlers.archive),
        // `unpin` and `drop` are left as they are on purpose in the plain form: a handler that its author did not think of.
        ...(strong ? { unpin: edits.record("unpin", handlers.unpin) } : {}),
        undoNotes: edits.undo,
        redoNotes: edits.redo,
        undoDraft: drafts.undo,
        redoDraft: drafts.redo,
      });
    }),
  );
