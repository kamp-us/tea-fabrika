/** The clean control and every broken copy, by name. Each broken copy has one planted mistake. */
import type { Layer } from "effect";

import * as Clean from "../../../edits/lib/Scoped.ts";
import { notesLayerWith } from "./page.ts";
import * as A from "./ScopedA.ts";
import * as B from "./ScopedB.ts";
import * as D from "./ScopedD.ts";
import * as E from "./ScopedE.ts";
import * as F from "./ScopedF.ts";
import * as G from "./ScopedG.ts";
import * as H from "./ScopedH.ts";
import * as I from "./ScopedI.ts";
import * as K from "./ScopedK.ts";

export interface Mutant {
  readonly what: string;
  readonly layer: Layer.Layer<any, never, never>;
}
const of = (what: string, layer: Layer.Layer<any, any, any>): Mutant => ({
  what,
  layer: layer as Layer.Layer<any, never, never>,
});
export const mutants: Record<string, Mutant> = {
  control: of("The unbroken Undo library through the copied page.", notesLayerWith(Clean)),
  A_redoKept: of("A new edit does not clear what can be redone.", notesLayerWith(A as never)),
  B_placeButton: of(
    "A button names the place of its edit in the history list only, so an old button fits a newer edit at the same place.",
    notesLayerWith(B as never),
  ),
  C_doubleEvent: of(
    "`saved` is said twice for every third note.",
    notesLayerWith(Clean, { doubleEvent: true }),
  ),
  D_forgetsOneMore: of(
    "An undo also drops the edit before it from the history. The notes themselves are right.",
    notesLayerWith(D as never),
  ),
  E_reopenForgetsRedo: of(
    "What can be redone is known only to the running copy that did the undo, so a reopen forgets it.",
    notesLayerWith(E as never),
  ),
  F_hiddenLimit: of(
    "The history silently keeps only the last 4 edits.",
    notesLayerWith(F as never),
  ),
  G_staleButtonWorks: of(
    "An old undo button still takes back whatever edit is next, and answers `undone`.",
    notesLayerWith(G as never),
  ),
  H_redoName: of(
    "The redo button shows the name of the oldest undone edit, not of the one it brings back.",
    notesLayerWith(H as never),
  ),
  I_sameOrigin: of(
    "Every history has the same mark, so a button from another record with the same edits fits here.",
    notesLayerWith(I as never),
  ),
  J_staleFind: of(
    "The search index is not rebuilt by an undo step, so `find` is wrong after an undo.",
    notesLayerWith(Clean, { staleFind: true }),
  ),
  K_redoOrder: of(
    "An undone edit goes to the wrong end of the redo list, so redo brings edits back in the wrong order.",
    notesLayerWith(K as never),
  ),
  L_archiveReply: of(
    "Archive answers the note as it was before, not archived.",
    notesLayerWith(Clean, { archiveReply: true }),
  ),
};
