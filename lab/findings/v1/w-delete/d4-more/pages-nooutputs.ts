/**
 * Cut 4: no `outputs`. Each output of Notes is a read with an empty payload. `candidate2/kalfa.ts` takes it as it is.
 * Undo's two outputs are schemas (`UndoContract.outputs`), so the author writes two reads for them by hand.
 */
import { Effect, Schema } from "effect";
import { Rpc, RpcGroup } from "effect/rpc";

import * as Sequence from "../../../../candidates/joined/lib/Sequence.ts";
import * as Undo from "../../../edits/lib/Scoped.ts";
import { Program, State } from "../../candidate2/kalfa.ts";
import * as UndoContract from "../../candidate2/UndoContract.ts";

const Note = Schema.Struct({ id: Schema.Int, text: Schema.String, archived: Schema.Boolean });
const List = Schema.Array(Note);
export const Notes = Program.make("notes", {
  inputs: RpcGroup.make(
    Rpc.make("save", { payload: { text: Schema.String }, success: Note }),
  ).merge(UndoContract.inputs),
  reads: RpcGroup.make(
    Rpc.make("active", { success: List }),
    Rpc.make("nextUndo", { success: UndoContract.Choice }),
    Rpc.make("nextRedo", { success: UndoContract.Choice }),
  ),
});
export const NotesLive = Notes.toLayer(
  Effect.gen(function* () {
    const notes = yield* State.make("notes", { schema: List, defaultValue: () => [] });
    const ids = yield* Sequence.make("note-ids");
    const edits = (yield* Undo.make("edits")).over([notes], { restores: [] });
    return {
      outputs: {},
      reads: {
        active: () => Effect.map(State.get(notes), (all) => all.filter((note) => !note.archived)),
        nextUndo: () => edits.outputs.nextUndo,
        nextRedo: () => edits.outputs.nextRedo,
      },
      inputs: {
        save: Effect.fnUntraced(function* ({ text }) {
          const note = { id: yield* ids.next, text, archived: false };
          yield* State.update(notes, (all) => [...all, note]);
          return note;
        }),
        ...edits.inputs,
      },
    };
  }),
);
