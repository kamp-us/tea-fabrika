/**
 * The Undo library (`../../../edits/lib/Scoped.ts`) with two library changes, 12 lines: its two outputs are given as
 * reads, and `restores` has a default, so the option leaves the author's page. Nothing in Kalfa changed.
 */
import { Effect } from "effect";

import type { State } from "../../../../candidates/joined/kalfa/index.ts";
import * as Scoped from "../../../edits/lib/Scoped.ts";

export const make = (name = "edits") =>
  Effect.map(Scoped.make(name), (library) => ({
    over: (states: ReadonlyArray<State.State<any>>) => {
      const { inputs, outputs } = library.over(states, { restores: [] });
      return {
        inputs,
        reads: { nextUndo: () => outputs.nextUndo, nextRedo: () => outputs.nextRedo },
      };
    },
  }));
/** A program with the contract and no Undo: both buttons are empty and both inputs are blocked. */
export const none = {
  inputs: {
    undo: () => Effect.succeed("blocked" as const),
    redo: () => Effect.succeed("blocked" as const),
  },
  reads: {
    nextUndo: () => Effect.succeed({ _tag: "Empty" as const }),
    nextRedo: () => Effect.succeed({ _tag: "Empty" as const }),
  },
};
