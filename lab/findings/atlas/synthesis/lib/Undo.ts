/**
 * Undo and redo for any program: `with: [Undo.library]`. It reads the finished steps from `Step.history` and takes their
 * writes back with `Step.revert`. The kernel has no hook for it, and a state that only goes forward stays where it is.
 */
import { Schema } from "effect";
import { Program, State, Step } from "../kalfa/index.ts";

export class Undone extends Schema.TaggedClass<Undone>()("undone", { step: Schema.Int, input: Schema.String }) {}
export class Redone extends Schema.TaggedClass<Redone>()("redone", { step: Schema.Int, input: Schema.String }) {}
export class NothingToUndo extends Schema.TaggedClass<NothingToUndo>()("nothing-to-undo", {}) {}
export class NothingToRedo extends Schema.TaggedClass<NothingToRedo>()("nothing-to-redo", {}) {}

/** The steps taken back and not put back, those that can be put back (last one first out), and the last step Undo saw. */
const stacks = State.make("Undo/stacks", {
  schema: Schema.Struct({ undone: Schema.Array(Schema.Int), redo: Schema.Array(Schema.Int), seen: Schema.Int }),
  defaultValue: () => ({ undone: [], redo: [], seen: 0 }),
  forwardOnly: true,
});

/** A step that somebody can take back: it changed a state that may go back, and it is not an undo or a redo. */
const ordinary = (step: Step.Commit) =>
  step.writes.some((write) => write.forwardOnly !== true) && !step.writes.some((write) => write.state === stacks.name);

export const library = {
  states: [stacks],
  inputs: {
    undo: Program.input({ payload: {}, says: [Undone, NothingToUndo], description: "Take back what the last step changed." }, function* () {
      const history = yield* Step.history;
      const mine = yield* State.get(stacks);
      const target = history.findLast((step) => ordinary(step) && !mine.undone.includes(step.seq));
      if (target === undefined) return yield* Program.say(new NothingToUndo());
      for (const write of target.writes) yield* Step.revert(write);
      // An ordinary step taken since the last undo or redo makes the old redo list stale.
      const stale = history.some((step) => step.seq > mine.seen && ordinary(step));
      yield* State.set(stacks, {
        undone: [...mine.undone, target.seq],
        redo: [...(stale ? [] : mine.redo), target.seq],
        seen: history.at(-1)!.seq,
      });
      yield* Program.say(new Undone({ step: target.seq, input: target.input }));
    }),
    redo: Program.input({ payload: {}, says: [Redone, NothingToRedo], description: "Put back what the last undo took back." }, function* () {
      const history = yield* Step.history;
      const mine = yield* State.get(stacks);
      const stale = history.some((step) => step.seq > mine.seen && ordinary(step));
      const target = stale ? undefined : history.find((step) => step.seq === mine.redo.at(-1));
      if (target === undefined) return yield* Program.say(new NothingToRedo());
      for (const write of target.writes) yield* Step.reapply(write);
      yield* State.set(stacks, {
        undone: mine.undone.filter((each) => each !== target.seq),
        redo: mine.redo.slice(0, -1),
        seen: history.at(-1)!.seq,
      });
      yield* Program.say(new Redone({ step: target.seq, input: target.input }));
    }),
  },
} as const;
