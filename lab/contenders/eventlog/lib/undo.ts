// Undo: takes back the last step, whatever folds it touched. Written against the kernel's public face only.
// It knows nothing of Notes. It moves a cursor: `undo` retracts a commit, `redo` restores it.
import { Effect, Schema } from "effect";
import type { EventDef } from "../kernel.ts";
import {
  emit,
  event,
  foldCommits,
  read,
  Restored,
  Retracted,
  step,
} from "../kernel.ts";

export const Undid = event("undo/undid", Schema.Struct({ seq: Schema.Number }));
export const Redid = event("undo/redid", Schema.Struct({ seq: Schema.Number }));
export const Nothing = event(
  "undo/nothing",
  Schema.Struct({ asked: Schema.Literals(["undo", "redo"]) }),
);

export interface Stack {
  readonly done: ReadonlyArray<number>;
  readonly undone: ReadonlyArray<number>;
}

/** `except`: events that change nothing (answers to questions). A step that said only those is not an undo target. */
export const make = (options?: {
  readonly except?: ReadonlyArray<EventDef<any>>;
  readonly depth?: number;
}) => {
  // How many steps back undo can go. Without a limit the stack is copied on every commit and a long log folds slowly.
  const depth = options?.depth ?? 100;
  const own = [Undid, Redid, Nothing];
  const quiet = [...own, ...(options?.except ?? [])];
  // `whole`: the stack must still see the commits it took back.
  const stack = foldCommits<Stack>(
    "undo/stack",
    { done: [], undone: [] },
    (state, commit) => {
      for (const entry of commit.events) {
        if (Undid.is(entry))
          return {
            done: state.done.slice(0, -1),
            undone: [...state.undone, Undid.decode(entry).seq],
          };
        if (Redid.is(entry))
          return {
            done: [...state.done, Redid.decode(entry).seq],
            undone: state.undone.slice(0, -1),
          };
        if (Nothing.is(entry)) return state;
      }
      // An ordinary step: it becomes the undo target and clears what could be redone.
      return commit.events.every((entry) => quiet.some((def) => def.is(entry)))
        ? state
        : { done: [...state.done.slice(-(depth - 1)), commit.seq], undone: [] };
    },
    { whole: true },
  );
  const undo = step(Schema.Struct({}), () =>
    Effect.gen(function* () {
      const seq = (yield* read(stack)).done.at(-1);
      if (seq === undefined) return yield* emit(Nothing({ asked: "undo" }));
      yield* emit(Retracted({ seq }));
      yield* emit(Undid({ seq }));
    }),
  );
  const redo = step(Schema.Struct({}), () =>
    Effect.gen(function* () {
      const seq = (yield* read(stack)).undone.at(-1);
      if (seq === undefined) return yield* emit(Nothing({ asked: "redo" }));
      yield* emit(Restored({ seq }));
      yield* emit(Redid({ seq }));
    }),
  );
  return { steps: { undo, redo }, stack };
};
