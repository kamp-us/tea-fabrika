/** After, with the challenger: one log of whole steps, and two undo commands over it. Three lines differ from before. */
import { Effect } from "effect";

import { Desk, DeskDraft, parts } from "../Desk.ts";
import * as Scoped from "../lib/Scoped.ts";

export const layer = (
  options: {
    readonly hiddenClear?: boolean;
    readonly crossed?: boolean;
    readonly draftKeepsToItself?: boolean;
    readonly marks?: boolean;
    /** The rule that needs no other command: each command says what it may put back, and refuses an edit that changed more. */
    readonly local?: boolean;
    readonly dependents?: boolean;
  } = {},
) =>
  Desk.toLayer(
    Effect.gen(function* () {
      const { draft, handlers, notes, pins } = yield* parts(options);
      const edits = yield* Scoped.make("edits", {
        marks: options.marks ?? true,
        dependents: options.dependents ?? true,
      });
      const inNotes = options.local
        ? edits.over([notes, pins], { restores: [draft] })
        : edits.over([notes, pins]);
      // `crossed` is a mistake made on purpose: the draft's command is over the notes.
      const inDraft = options.crossed
        ? edits.over([notes, pins])
        : options.local
          ? edits.over([draft], { restores: [] })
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

/**
 * The same program with the notes' undo command and its handlers taken away. The draft's line is the same line.
 * `local` is the rule that asks no other command.
 */
export const draftOnly = ({ local = false }: { readonly local?: boolean } = {}) =>
  DeskDraft.toLayer(
    Effect.gen(function* () {
      const { draft, handlers } = yield* parts();
      const edits = yield* Scoped.make("edits");
      const inDraft = local
        ? edits.over([draft], { restores: [] })
        : edits.over([draft], { shared: "refuse" });
      return DeskDraft.of({ ...handlers, undoDraft: inDraft.undo, redoDraft: inDraft.redo });
    }),
  );
